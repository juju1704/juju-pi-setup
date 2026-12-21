let __piSubBridge = (() => {
  const calls = new Map();
  const agents = new Map();
  const runs = new Map();
  const wfRuns = new Map();
  const wfPending = [];
  const wfPendingRuns = new Map();
  const short = (v, n) => typeof v === "string" && v.trim()
    ? v.trim().replace(/\s+/g, " ").slice(0, n || 120)
    : undefined;
  const textOf = (res) => {
    try {
      let c = res && res.content;
      if (Array.isArray(c)) {
        return c.filter((x) => x && x.type === "text" && typeof x.text === "string")
          .map((x) => x.text).join("\n").slice(0, 4000);
      }
      if (typeof c === "string") return c.slice(0, 4000);
    } catch (e) {}
    return undefined;
  };
  const cleanOutput = (t) => typeof t === "string"
    ? t.replace(/\r/g, "")
      .split(/\n\n(?:Retention-managed|Session file|Parent action|Workflow receipt|Child runs)/)[0]
      .trim().slice(0, 2000)
    : undefined;
  const stateOf = (v) => {
    const s = String(v || "").toLowerCase();
    if (["complete", "completed", "done", "success", "ok"].includes(s)) return "done";
    if (["failed", "error", "stopped", "rejected", "cancelled", "canceled", "timed_out", "timeout"].includes(s)) return "failed";
    return "running";
  };
  const send = (type, fields) => emit({ ...base2(threadId, turnId), type, ...fields });
  const start = (aid, parent, desc, kind, model, prompt) => {
    if (!aid || agents.has(aid)) return;
    agents.set(aid, { status: "running", tools: 0, cur: undefined, type: short(kind, 100) });
    send("subagent.started", {
      agentId: aid,
      parentItemId: parent || aid,
      description: short(desc, 200) || short(kind, 100) || "Subagent",
      ...(kind ? { subagentType: short(kind, 100) } : {}),
      ...(model ? { model: short(model, 100) } : {}),
      ...(prompt ? { prompt: short(prompt, 400) } : {}),
    });
  };
  const update = (aid, fields) => {
    const a = agents.get(aid);
    if (!a || a.status !== "running") return;
    send("subagent.updated", { agentId: aid, ...fields });
  };
  const done = (aid, status, output) => {
    const a = agents.get(aid);
    if (!a || a.status !== "running") return;
    a.status = status === "failed" ? "failed" : "done";
    send("subagent.completed", {
      agentId: aid,
      status: a.status,
      ...(output ? { output: String(output).slice(0, 4000) } : {}),
    });
  };
  const applyActivity = (aid, child, run) => {
    const a = agents.get(aid);
    if (!a) return;
    const act = (child && child.activity) || (run && run.activity) || {};
    const tc = Math.max(
      Number(act.toolCount) || 0,
      Number(child && child.activity && child.activity.toolCount) || 0,
    );
    const cur = short(act.currentTool, 60) || short(child && child.activity && child.activity.currentTool, 60);
    if (tc > a.tools) {
      const items = [];
      for (let n = a.tools + 1; n <= Math.min(tc, a.tools + 8); n += 1) {
        items.push({ kind: "tool", itemId: aid + ":t" + n, name: cur || "tool", ok: true });
      }
      a.tools = tc;
      update(aid, { entries: items });
    }
    if (cur && a.cur !== cur) {
      a.cur = cur;
      update(aid, { liveText: "Tool: " + cur });
    }
  };
  const applyRun = (run, forceCall) => {
    if (!run || typeof run !== "object") return;
    const isWf = run.kind === "workflow";
    if (isWf) {
      let callId = forceCall || wfRuns.get(run.id);
      if (!callId && wfPending.length === 1) {
        callId = wfPending[0];
        if (callId) wfRuns.set(run.id, callId);
      }
      if (!callId && wfPending.length > 1) {
        wfPendingRuns.set(run.id, run);
        return;
      }
      if (!callId) callId = run.id;
      const parent = callId;
      const kids = [];
      const walk = (n, d) => {
        if (!n || d > 4) return;
        if (Array.isArray(n.children) && n.children.length) {
          for (const c of n.children) walk(c, d + 1);
        } else {
          kids.push(n);
        }
      };
      if (Array.isArray(run.children) && run.children.length) {
        for (const c of run.children) walk(c, 0);
      } else {
        kids.push(run);
      }
      for (const c of kids) {
        const aid = run.id + ":" + (c.id != null ? c.id : "0");
        start(aid, parent, short(c.label || c.task || run.label || c.agent, 200), c.agent || run.label, c.model);
        applyActivity(aid, c, run);
        const st = stateOf(c.state || run.state);
        if (st !== "running") done(aid, st);
      }
      return;
    }
    const child = (Array.isArray(run.children) && run.children[0]) || {};
    let aid = runs.get(run.id);
    if (!aid) {
      const label = short(child.label, 200);
      const typ = short(child.agent || run.label, 100);
      for (const call of calls.values()) {
        if (call.workflow || !call.agentId || call.runId) continue;
        const a = call.args || {};
        if ((label && short(a.label || a.description, 200) === label)
          || (!label && typ && short(a.agent, 100) === typ)) {
          aid = call.agentId;
          call.runId = run.id;
          runs.set(run.id, aid);
          break;
        }
      }
    }
    if (!aid) {
      let pendingSingle = false;
      for (const call of calls.values()) {
        if (!call.workflow && call.agentId && !call.runId) {
          pendingSingle = true;
          break;
        }
      }
      if (pendingSingle) return;
      aid = run.id;
      start(aid, run.id, short(child.label || run.label, 200), child.agent || run.label, child.model);
    }
    applyActivity(aid, child, run);
    const st = stateOf(child.state || run.state);
    if (st !== "running") done(aid, st);
  };
  const observe = function (evt) {
    if (!evt || typeof evt !== "object") return;
    if (evt.type === "tool_execution_start" && evt.toolName === "subagent") {
      const a = evt.args && typeof evt.args === "object" ? evt.args : {};
      if (a.action && a.action !== "run") return;
      const call = { toolCallId: evt.toolCallId, args: a };
      calls.set(evt.toolCallId, call);
      if (Array.isArray(a.tasks) && a.tasks.length) {
        call.workflow = true;
        call.tasks = [];
        for (let i = 0; i < a.tasks.length; i += 1) {
          const t = a.tasks[i] && typeof a.tasks[i] === "object" ? a.tasks[i] : {};
          const aid = evt.toolCallId + ":" + i;
          call.tasks.push(aid);
          start(aid, evt.toolCallId, short(t.label || t.task || t.description || t.agent, 200), t.agent, t.model, t.task);
        }
        return;
      }
      if (a.workflow || a.workflowScript || a.workflowScriptPath || !a.task) {
        call.workflow = true;
        wfPending.push(evt.toolCallId);
        return;
      }
      call.agentId = evt.toolCallId;
      start(evt.toolCallId, evt.toolCallId, short(a.label || a.description || a.task || a.agent, 200), a.agent, a.model, a.task);
      return;
    }
    if (evt.type === "tool_execution_end" && evt.toolName === "subagent") {
      const call = calls.get(evt.toolCallId);
      const d = evt.result && evt.result.details && typeof evt.result.details === "object" ? evt.result.details : {};
      const out = textOf(evt.result);
      const rid = typeof d.runId === "string" ? d.runId
        : typeof d.asyncId === "string" ? d.asyncId
          : typeof d.workflowRunId === "string" ? d.workflowRunId : undefined;
      if (call && call.workflow) {
        if (rid) {
          wfRuns.set(rid, evt.toolCallId);
          const idx = wfPending.indexOf(evt.toolCallId);
          if (idx >= 0) wfPending.splice(idx, 1);
          if (wfPendingRuns.has(rid)) {
            const pr = wfPendingRuns.get(rid);
            wfPendingRuns.delete(rid);
            applyRun(pr, evt.toolCallId);
          }
        }
        if (Array.isArray(d.childRuns)) {
          for (const c of d.childRuns) if (c && typeof c.runId === "string") wfRuns.set(c.runId, evt.toolCallId);
        }
        const isAsync = !!(d.asyncId || d.asyncDir || (rid && Array.isArray(d.results) && d.results.length === 0));
        if (!isAsync && Array.isArray(d.results) && d.results.length) {
          for (let i = 0; i < d.results.length; i += 1) {
            const r = d.results[i] && typeof d.results[i] === "object" ? d.results[i] : {};
            const aid = evt.toolCallId + ":r" + i;
            start(aid, evt.toolCallId, short(r.label || r.task || r.title || r.agent, 200), r.agent, r.model);
            const st = stateOf(r.status || r.outcome || r.state);
            done(aid, evt.isError || st === "failed" ? "failed" : "done", typeof r.output === "string" ? r.output : cleanOutput(out));
          }
        }
        return;
      }
      if (call && Array.isArray(call.tasks)) {
        if (!rid && Array.isArray(d.results)) {
          for (let i = 0; i < call.tasks.length; i += 1) {
            const r = d.results[i] && typeof d.results[i] === "object" ? d.results[i] : {};
            const st = stateOf(r.status || r.outcome || r.state);
            done(call.tasks[i], evt.isError || st === "failed" ? "failed" : "done", typeof r.output === "string" ? r.output : cleanOutput(out));
          }
        } else if (!rid) {
          for (const aid of call.tasks) done(aid, evt.isError ? "failed" : "done", cleanOutput(out));
        }
        return;
      }
      if (call && call.agentId) {
        const isAsync = !!(d.asyncId || d.asyncDir
          || (rid && Array.isArray(d.results) && d.results.length === 0)
          || (out && out.indexOf("Detached") !== -1));
        if (rid) {
          runs.set(rid, call.agentId);
          call.runId = rid;
        }
        if (Array.isArray(d.childRuns)) {
          for (const c of d.childRuns) if (c && typeof c.runId === "string") runs.set(c.runId, call.agentId);
        }
        if (!isAsync) {
          let ok = !evt.isError && !(evt.result && evt.result.isError) && !d.isError;
          const r0 = Array.isArray(d.results) ? d.results[0] : undefined;
          if (r0 && stateOf(r0.status || r0.outcome || r0.state) === "failed") ok = false;
          done(call.agentId, ok ? "done" : "failed", cleanOutput(out) || (r0 && typeof r0.output === "string" ? r0.output : undefined));
        }
      }
      return;
    }
    if (evt.type === "message_end" && evt.message && evt.message.role === "custom" && evt.message.customType === "subagent-notify") {
      const m = evt.message;
      const det = m.details || {};
      const list = Array.isArray(det.runs) ? det.runs : [];
      const out = cleanOutput(typeof m.content === "string" ? m.content : undefined);
      for (const r of list) {
        if (!r || typeof r !== "object") continue;
        const status = stateOf(r.status || r.outcome || r.state) === "done" ? "done" : "failed";
        const id = r.runId || r.asyncId || r.id;
        if (id && runs.has(id)) {
          done(runs.get(id), status, out);
        } else if (r.agent) {
          for (const [aid, a] of agents) {
            if (a.status === "running" && a.type === short(r.agent, 100)) {
              done(aid, status, out);
              break;
            }
          }
        }
        if (Array.isArray(r.childRuns)) {
          for (const c of r.childRuns) {
            if (!c || typeof c !== "object") continue;
            const cid = c.runId || c.id;
            const cst = stateOf(c.status || c.outcome || c.state) === "done" ? "done" : "failed";
            if (cid && runs.has(cid)) {
              done(runs.get(cid), cst, out);
            } else if (c.agent) {
              for (const [aid, a] of agents) {
                if (a.status === "running" && a.type === short(c.agent, 100)) {
                  done(aid, cst, out);
                  break;
                }
              }
            }
          }
        }
      }
      return;
    }
    if (evt.type === "extension_ui_request" && evt.method === "setWidget" && evt.widgetKey === "subagent-async") {
      const lines = Array.isArray(evt.widgetLines) ? evt.widgetLines : [];
      for (const line of lines) {
        if (typeof line !== "string" || line.indexOf("PI_SUBAGENT_ASYNC_JSON:") !== 0) continue;
        try {
          const j = JSON.parse(line.slice(line.indexOf("{")));
          if (Array.isArray(j.runs)) for (const r of j.runs) applyRun(r);
        } catch (e) {}
      }
    }
  };
  observe.hasRunning = () => {
    for (const a of agents.values()) if (a.status === "running") return true;
    return false;
  };
  return observe;
})();