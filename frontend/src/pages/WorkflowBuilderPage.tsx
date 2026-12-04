import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  addEdge,
  Background,
  Controls,
  Handle,
  MiniMap,
  Position,
  ReactFlow,
  useEdgesState,
  useNodesState,
  type Connection,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  ArrowLeft,
  ArrowRight,
  Bot,
  Check,
  ChevronDown,
  CircleCheck,
  Clock3,
  GitBranch,
  Plus,
  Save,
  Sparkles,
  ShieldCheck,
  Trash2,
  Workflow as WorkflowIcon,
  Zap,
} from "lucide-react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { apiRequest, jsonBody, type PlanningResult, type Tool, type TriggerType, type Workflow, type WorkflowDefinition, type WorkflowStep } from "../lib/api";
import { ErrorState, LoadingState, PageHeader, StatusPill } from "../components/UI";

type CanvasKind = "trigger" | "action" | "condition" | "approval" | "delay" | "agent" | "validation" | "end" | "notification";
interface BuilderNodeData extends Record<string, unknown> {
  label: string;
  kind: CanvasKind;
  tool?: string;
  inputs?: Record<string, unknown>;
  condition?: string;
  reason?: string;
  seconds?: number;
  config_error?: string;
}
type FlowNode = Node<BuilderNodeData, "workflowNode">;
type BuilderEdge = Edge;

const kindMeta: Record<CanvasKind, { label: string; icon: typeof Zap; color: string }> = {
  trigger: { label: "Trigger", icon: WorkflowIcon, color: "node-trigger" },
  action: { label: "Action", icon: Zap, color: "node-action" },
  condition: { label: "Condition", icon: GitBranch, color: "node-condition" },
  approval: { label: "Approval", icon: ShieldCheck, color: "node-approval" },
  delay: { label: "Delay", icon: Clock3, color: "node-delay" },
  agent: { label: "Agent task", icon: Bot, color: "node-agent" },
  validation: { label: "Validation", icon: CircleCheck, color: "node-validation" },
  end: { label: "End", icon: Check, color: "node-end" },
  notification: { label: "Notification", icon: Sparkles, color: "node-notification" },
};

function WorkflowFlowNode({ data, selected }: NodeProps<FlowNode>) {
  const meta = kindMeta[data.kind];
  const Icon = meta.icon;
  const special = data.kind === "trigger" || data.kind === "end";
  return (
    <div className={`flow-card ${meta.color}${selected ? " selected" : ""}`}>
      {data.kind !== "trigger" && <Handle type="target" position={Position.Left} />}
      <div className="flow-card-icon"><Icon size={16} /></div>
      <div className="flow-card-label"><small>{meta.label}</small><strong>{data.label}</strong></div>
      {!special && <span className="flow-card-dot" />}
      {data.kind !== "end" && <Handle type="source" position={Position.Right} />}
    </div>
  );
}

const nodeTypes = { workflowNode: WorkflowFlowNode };

function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function canvasFromWorkflow(workflow: Workflow): { nodes: FlowNode[]; edges: BuilderEdge[] } {
  const nodeKinds: Record<string, CanvasKind> = {};
  const builderMetadata = workflow.metadata.taskflow_builder;
  const storedNodeKinds = isJsonObject(builderMetadata) ? builderMetadata.node_kinds : null;
  if (typeof storedNodeKinds === "object" && storedNodeKinds !== null && !Array.isArray(storedNodeKinds)) {
    for (const [id, kind] of Object.entries(storedNodeKinds)) {
      if (kind === "agent" || kind === "validation") nodeKinds[id] = kind;
    }
  }
  const nodes: FlowNode[] = [{
    id: "trigger",
    type: "workflowNode",
    position: { x: 70, y: 205 },
    data: { kind: "trigger", label: workflow.trigger.type },
    draggable: false,
  }];
  const edges: BuilderEdge[] = [];
  workflow.steps.forEach((step, index) => {
    const position = { x: 335 + (index % 3) * 250, y: 105 + Math.floor(index / 3) * 160 };
    const kind: CanvasKind = nodeKinds[step.id] ?? step.type;
    nodes.push({
      id: step.id,
      type: "workflowNode",
      position,
      data: {
        kind,
        label: step.name,
        tool: step.tool ?? undefined,
        inputs: step.inputs,
        condition: step.branches[0]?.condition ?? "",
        reason: step.approval.reason ?? "",
        seconds: Number(step.inputs.seconds ?? 30),
      },
    });
    for (const dependency of step.dependencies) edges.push({ id: `e-${dependency}-${step.id}`, source: dependency, target: step.id, type: "smoothstep" });
    for (const branch of step.branches) edges.push({ id: `b-${step.id}-${branch.target_step_id}`, source: step.id, target: branch.target_step_id, type: "smoothstep", label: "branch" });
  });
  if (isJsonObject(builderMetadata) && builderMetadata.end_marker === true) {
    nodes.push({
      id: "end-marker",
      type: "workflowNode",
      position: { x: 1035, y: 205 },
      data: { kind: "end", label: "End" },
    });
  }
  return { nodes, edges };
}

function initialCanvas(): { nodes: FlowNode[]; edges: BuilderEdge[] } {
  return {
    nodes: [{
      id: "trigger",
      type: "workflowNode",
      position: { x: 70, y: 205 },
      data: { kind: "trigger", label: "manual" },
      draggable: false,
    }],
    edges: [],
  };
}

function toDefinition(
  name: string,
  description: string,
  trigger: TriggerType,
  nodes: FlowNode[],
  edges: BuilderEdge[],
  metadata: Record<string, unknown>,
): WorkflowDefinition {
  const stepNodes = nodes.filter((node) => !["trigger", "end"].includes(node.data.kind));
  const steps: WorkflowStep[] = stepNodes.map((node) => {
    const { kind, label, tool, inputs = {}, condition = "", reason = "", seconds = 30 } = node.data;
    const type: WorkflowStep["type"] =
      kind === "agent" ? "action" : kind === "validation" ? "condition" : kind as WorkflowStep["type"];
    const dependencies = edges
      .filter((edge) => edge.target === node.id && stepNodes.some((candidate) => candidate.id === edge.source))
      .map((edge) => edge.source);
    const branches = type === "condition"
      ? edges
          .filter((edge) => edge.source === node.id && stepNodes.some((candidate) => candidate.id === edge.target))
          .map((edge) => ({ condition: condition.trim(), target_step_id: edge.target }))
      : [];
    return {
      id: node.id,
      name: label.trim(),
      type,
      tool: type === "action" ? tool ?? null : null,
      inputs: type === "delay" ? { seconds: Number(seconds) } : inputs,
      dependencies,
      branches,
      on_failure_step_id: null,
      timeout_seconds: 300,
      retry: { max_attempts: 1, backoff_seconds: 0 },
      approval: type === "approval" ? { required: true, reason: reason.trim() || null } : { required: false },
    };
  });
  const builderNodeKinds: Record<string, string> = {};
  for (const node of stepNodes) {
    if (node.data.kind === "agent" || node.data.kind === "validation") {
      builderNodeKinds[node.id] = node.data.kind;
    }
  }
  return {
    name: name.trim(),
    description: description.trim() || null,
    trigger: { type: trigger, config: {} },
    steps,
    metadata: {
      ...metadata,
      taskflow_builder: {
        node_kinds: builderNodeKinds,
        end_marker: nodes.some((node) => node.data.kind === "end"),
      },
    },
  };
}

function validateCanvas(
  definition: WorkflowDefinition,
  nodes: FlowNode[],
  edges: BuilderEdge[],
): string[] {
  const problems: string[] = [];
  const stepNodes = nodes.filter((node) => !["trigger", "end"].includes(node.data.kind));
  if (!definition.name) problems.push("Give your workflow a name.");
  if (stepNodes.length === 0) problems.push("Add at least one step before saving.");
  if (stepNodes.some((node) => !node.data.label.trim())) problems.push("Every step needs a name.");
  if (stepNodes.some((node) => node.data.config_error)) problems.push("Fix the invalid configuration values before saving.");
  if (stepNodes.some((node) => node.data.kind === "action" && !node.data.tool)) problems.push("Choose an available tool for each Action.");
  if (stepNodes.some((node) => node.data.kind === "agent" && !node.data.tool)) problems.push("Choose an available safe tool for each Agent task. Agent orchestration is not a persisted workflow step in this API.");
  if (stepNodes.some((node) => node.data.kind === "condition" || node.data.kind === "validation")) {
    const branchNodes = stepNodes.filter((node) => node.data.kind === "condition" || node.data.kind === "validation");
    for (const node of branchNodes) {
      if (!node.data.condition?.trim()) problems.push(`${node.data.label || "Condition"} needs a branch expression.`);
      else if (!isValidCondition(node.data.condition)) problems.push(`${node.data.label || "Condition"} has an invalid expression. Use a supported reference, operator, and JSON comparison value.`);
      if (!edges.some((edge) => edge.source === node.id && stepNodes.some((candidate) => candidate.id === edge.target))) {
        problems.push(`${node.data.label || "Condition"} must connect to at least one workflow step.`);
      }
      for (const node of stepNodes.filter((candidate) => candidate.data.kind === "delay")) {
        if (!Number.isFinite(node.data.seconds) || (node.data.seconds ?? -1) < 0 || (node.data.seconds ?? 86401) > 86400) {
          problems.push(`${node.data.label || "Delay"} must be between 0 and 86400 seconds.`);
        }
      }
    }
  }
  const stepIds = new Set(stepNodes.map((node) => node.id));
  for (const step of definition.steps) {
    if (new Set(step.dependencies).size !== step.dependencies.length) problems.push(`${step.name} has duplicate connections.`);
    if (step.dependencies.includes(step.id)) problems.push(`${step.name} cannot connect to itself.`);
    if (step.type === "condition" && !step.branches.length) problems.push(`${step.name} must branch to a step.`);
  }
  const adjacency = new Map<string, string[]>();
  for (const id of stepIds) adjacency.set(id, []);
  for (const edge of edges) {
    if (stepIds.has(edge.source) && stepIds.has(edge.target)) adjacency.get(edge.source)?.push(edge.target);
  }
  const visiting = new Set<string>();
  const visited = new Set<string>();
  function visit(id: string) {
    if (visiting.has(id)) { problems.push("Connections must not create a cycle."); return; }
    if (visited.has(id)) return;
    visiting.add(id);
    for (const target of adjacency.get(id) ?? []) visit(target);
    visiting.delete(id);
    visited.add(id);
  }
  for (const id of stepIds) visit(id);
  return [...new Set(problems)];
}

function isValidCondition(value: string) {
  const match = value.match(/^\s*(\{\{(?:trigger|steps)\.[A-Za-z0-9_.-]+\}\})\s+(is_empty|is_not_empty|contains|not_contains|==|!=|>=|<=|>|<)(?:\s+(.+?))?\s*$/);
  if (!match) return false;
  const [, , operator, expected] = match;
  if (operator === "is_empty" || operator === "is_not_empty") return expected === undefined;
  if (expected === undefined) return false;
  try {
    JSON.parse(expected);
    return true;
  } catch {
    return false;
  }
}

export default function WorkflowBuilderPage({ aiMode = false }: { aiMode?: boolean }) {
  const { workflowId } = useParams();
  const navigate = useNavigate();
  const [workflow, setWorkflow] = useState<Workflow | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [trigger, setTrigger] = useState<TriggerType>("manual");
  const [metadata, setMetadata] = useState<Record<string, unknown>>({});
  const [tools, setTools] = useState<Tool[]>([]);
  const [nodes, setNodes, onNodesChange] = useNodesState<FlowNode>(initialCanvas().nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState<BuilderEdge>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(Boolean(workflowId));
  const [error, setError] = useState("");
  const [validation, setValidation] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [planning, setPlanning] = useState(false);
  const [planningResult, setPlanningResult] = useState<PlanningResult | null>(null);
  const [aiBusy, setAiBusy] = useState(false);

  const selectedNode = nodes.find((node) => node.id === selectedId) ?? null;
  const availableTools = tools.filter((tool) => tool.availability_status === "available");

  useEffect(() => {
    apiRequest<{ data: Tool[] }>("/tools")
      .then((response) => setTools(response.data))
      .catch((caught: unknown) => setError(caught instanceof Error ? caught.message : "Could not load the tool catalog."));
  }, []);

  useEffect(() => {
    if (!workflowId) return;
    let active = true;
    setLoading(true);
    apiRequest<{ data: Workflow }>(`/workflows/${workflowId}`)
      .then(({ data }) => {
        if (!active) return;
        const canvas = canvasFromWorkflow(data);
        setWorkflow(data);
        setName(data.name);
        setDescription(data.description ?? "");
        setTrigger(data.trigger.type);
        setMetadata(data.metadata);
        setNodes(canvas.nodes);
        setEdges(canvas.edges);
      })
      .catch((caught: unknown) => {
        if (active) setError(caught instanceof Error ? caught.message : "Could not load this workflow.");
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [workflowId, setEdges, setNodes]);

  const definition = useMemo(() => toDefinition(name, description, trigger, nodes, edges, metadata), [name, description, trigger, nodes, edges, metadata]);

  const onConnect = useCallback((connection: Connection) => {
    setEdges((current) => addEdge({ ...connection, type: "smoothstep", animated: false }, current));
    setSaved(false);
  }, [setEdges]);

  function addNode(kind: CanvasKind) {
    if (kind === "end" && nodes.some((node) => node.data.kind === "end")) return;
    const id = `${kind}-${crypto.randomUUID().slice(0, 8)}`;
    const next: FlowNode = {
      id,
      type: "workflowNode",
      position: { x: 330 + (nodes.length % 3) * 235, y: 95 + Math.floor(nodes.length / 3) * 145 },
      data: {
        kind,
        label: kindMeta[kind].label,
        inputs: {},
        tool: availableTools[0]?.name,
        condition: "{{trigger.approved}} == true",
        reason: "",
        seconds: 30,
      },
    };
    setNodes((current) => [...current, next]);
    setSelectedId(id);
    setSaved(false);
  }

  function updateSelected(patch: Partial<BuilderNodeData>) {
    if (!selectedId) return;
    setNodes((current) => current.map((node) => node.id === selectedId ? { ...node, data: { ...node.data, ...patch } } : node));
    setSaved(false);
  }

  function removeSelected() {
    if (!selectedId || selectedId === "trigger") return;
    setNodes((current) => current.filter((node) => node.id !== selectedId));
    setEdges((current) => current.filter((edge) => edge.source !== selectedId && edge.target !== selectedId));
    setSelectedId(null);
    setSaved(false);
  }

  async function saveDraft() {
    const problems = validateCanvas(definition, nodes, edges);
    setValidation(problems);
    if (problems.length) return;
    setBusy(true);
    setError("");
    try {
      const path = workflowId ? `/workflows/${workflowId}` : "/workflows";
      const result = await apiRequest<{ data: Workflow }>(path, {
        method: workflowId ? "PUT" : "POST",
        body: jsonBody(definition),
      });
      setWorkflow(result.data);
      setMetadata(result.data.metadata);
      setName(result.data.name);
      setSaved(true);
      if (!workflowId) navigate(`/workflows/${result.data.id}/builder`, { replace: true });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save your workflow.");
    } finally {
      setBusy(false);
    }
  }

  async function publish() {
    if (!workflowId) {
      setValidation(["Save this workflow as a draft before publishing."]);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await apiRequest<{ data: Workflow }>(`/workflows/${workflowId}/publish`, { method: "POST" });
      setWorkflow(result.data);
      setSaved(true);
      setValidation([]);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not publish workflow.");
    } finally {
      setBusy(false);
    }
  }

  async function createAIDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPlanning(true);
    setError("");
    setPlanningResult(null);
    try {
      const result = await apiRequest<{ data: PlanningResult }>("/workflows/plan", {
        method: "POST",
        body: jsonBody({ prompt }),
      });
      setPlanningResult(result.data);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "AI workflow planning failed.");
    } finally {
      setPlanning(false);
    }
  }

  async function publishAIDraft() {
    if (!planningResult) return;
    setAiBusy(true);
    setError("");
    try {
      const result = await apiRequest<{ data: Workflow }>(`/workflows/${planningResult.workflow.id}/publish`, { method: "POST" });
      setPlanningResult({ ...planningResult, workflow: result.data });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not publish this draft.");
    } finally {
      setAiBusy(false);
    }
  }

  if (loading) return <div className="page-content"><LoadingState label="Opening visual builder..." /></div>;

  if (aiMode) {
    return (
      <div className="page-content">
        <PageHeader eyebrow="AI WORKFLOW STUDIO" title="Start with a description" description="Turn a plain-language request into a draft you can review and refine before publishing." />
        <div className="ai-create-layout">
          <section className="panel ai-prompt-card">
            <div className="ai-prompt-title"><span className="ai-spark"><Sparkles size={18} /></span><div><h2>What would you like to automate?</h2><p>Be specific about the trigger, key steps, and any approvals.</p></div></div>
            <form onSubmit={createAIDraft}>
              <label className="sr-label" htmlFor="workflow-prompt">Describe your workflow</label>
              <textarea id="workflow-prompt" value={prompt} onChange={(event) => setPrompt(event.target.value)} minLength={10} maxLength={4000} required placeholder="When a new support request arrives, categorize it, notify the right team, and ask for approval before closing high-priority cases..." />
              <div className="prompt-footer"><span>{prompt.length}/4000 characters | Your draft is saved for review</span><button className="button button-primary" disabled={planning || prompt.trim().length < 10}>{planning ? "Planning..." : "Generate draft"}<Sparkles size={15} /></button></div>
            </form>
            <div className="ai-note"><ShieldCheck size={16} /><span>Nothing executes automatically. Generated workflows are saved as unpublished drafts.</span></div>
          </section>
          <aside className="panel ai-guidance">
            <span className="eyebrow">A GOOD PROMPT INCLUDES</span>
            <div className="guidance-row"><span>01</span><div><strong>What starts it</strong><small>Manual, schedule, webhook or event</small></div></div>
            <div className="guidance-row"><span>02</span><div><strong>What should happen</strong><small>Clear, ordered steps and outcomes</small></div></div>
            <div className="guidance-row"><span>03</span><div><strong>Where you want control</strong><small>Add approvals before sensitive actions</small></div></div>
          </aside>
        </div>
        {error && <ErrorState message={error} />}
        {planningResult && (
          <section className="panel ai-review">
            <div className="review-top"><span className="review-badge"><Sparkles size={15} /> GENERATED DRAFT</span><StatusPill status={planningResult.workflow.is_published ? "published" : "draft"} /></div>
            <h2>{planningResult.workflow.name}</h2>
            <p className="review-summary">{planningResult.intent_summary}</p>
            <div className="review-rationale"><strong>Why this plan</strong><p>{planningResult.rationale}</p></div>
            {planningResult.assumptions.length > 0 && <div className="assumptions"><strong>Assumptions to review</strong>{planningResult.assumptions.map((item, index) => <p key={index}><span>{index + 1}</span>{item}</p>)}</div>}
            <div className="review-steps">
              <strong>Draft workflow <span>{planningResult.workflow.steps.length} steps | provider {planningResult.provider}</span></strong>
              {planningResult.workflow.steps.map((step, index) => <div key={step.id} className="review-step"><span>{String(index + 1).padStart(2, "0")}</span><div><strong>{step.name}</strong><small>{step.type}{step.tool ? ` | ${step.tool}` : ""}</small></div></div>)}
            </div>
            <div className="review-actions">
              <Link to={`/workflows/${planningResult.workflow.id}/builder`} className="button button-secondary"><GitBranch size={16} />Review in visual builder</Link>
              {!planningResult.workflow.is_published && <button type="button" className="button button-primary" disabled={aiBusy} onClick={() => void publishAIDraft()}>{aiBusy ? "Publishing..." : "Publish reviewed draft"}<ArrowRight size={15} /></button>}
              {planningResult.workflow.is_published && <span className="success-text"><Check size={16} />Published as v{planningResult.workflow.published_version}</span>}
            </div>
          </section>
        )}
      </div>
    );
  }

  return (
    <div className="builder-page">
      <header className="builder-toolbar">
        <div className="builder-breadcrumb"><Link to={workflowId ? `/workflows/${workflowId}` : "/workflows"} aria-label="Back to workflow"><ArrowLeft size={17} /></Link><span className="breadcrumb-sep">/</span><span>{workflow ? `v${workflow.current_version}` : "New workflow"}</span><ChevronDown size={14} /></div>
        <label className="builder-name"><span className="sr-only">Workflow name</span><input value={name} onChange={(event) => { setName(event.target.value); setSaved(false); }} maxLength={120} placeholder="Untitled workflow" /></label>
        <div className="builder-toolbar-actions">
          {saved && <span className="saved-indicator"><Check size={14} />Saved</span>}
          <button className="button button-secondary" type="button" onClick={() => void saveDraft()} disabled={busy}>{busy ? "Saving..." : <><Save size={15} />Save draft</>}</button>
          <button className="button button-primary" type="button" onClick={() => void publish()} disabled={busy || workflow?.is_published}>{busy ? "Working..." : <>Publish<ArrowRight size={15} /></>}</button>
        </div>
      </header>
      <div className="builder-content">
        {error && <ErrorState message={error} />}
        <aside className="node-palette">
          <div className="palette-heading"><strong>Workflow steps</strong><small>Click to add to canvas</small></div>
          <button type="button" className="palette-item palette-trigger" onClick={() => setSelectedId("trigger")}><span><WorkflowIcon size={16} /></span><div><strong>Trigger</strong><small>Starts your workflow</small></div><ChevronDown size={14} /></button>
          <p className="palette-caption">CORE STEPS</p>
          {(["action", "condition", "delay", "approval"] as CanvasKind[]).map((kind) => <PaletteButton key={kind} kind={kind} onClick={() => addNode(kind)} />)}
          <p className="palette-caption">ADVANCED</p>
          {(["agent", "validation", "notification", "end"] as CanvasKind[]).map((kind) => <PaletteButton key={kind} kind={kind} onClick={() => addNode(kind)} disabled={kind === "end" && nodes.some((node) => node.data.kind === "end")} />)}
          <div className="palette-footnote"><Bot size={15} /><span>Agent task maps to an available safe-tool action. AI orchestration is not a workflow step in the current API.</span></div>
          <div className="palette-footnote"><CircleCheck size={15} /><span>Validation maps to a condition branch. End is a visual-only marker.</span></div>
        </aside>
        <section className="canvas-wrap" aria-label="Visual workflow canvas">
          <div className="canvas-topline"><span><span className="canvas-live" />{workflow?.is_published ? "Published version | edits create a new draft" : "Draft canvas"}</span><div><label htmlFor="trigger-type">Trigger</label><select id="trigger-type" value={trigger} onChange={(event) => { setTrigger(event.target.value as TriggerType); setNodes((current) => current.map((node) => node.id === "trigger" ? { ...node, data: { ...node.data, label: event.target.value } } : node)); setSaved(false); }}><option value="manual">Manual</option><option value="schedule">Schedule</option><option value="webhook">Webhook</option><option value="event">Event</option></select></div></div>
          <div className="canvas">
            <ReactFlow<FlowNode, BuilderEdge>
              nodes={nodes}
              edges={edges}
              nodeTypes={nodeTypes}
              onNodesChange={(changes) => { onNodesChange(changes); setSaved(false); }}
              onEdgesChange={(changes) => { onEdgesChange(changes); setSaved(false); }}
              onConnect={onConnect}
              onNodeClick={(_, node) => setSelectedId(node.id)}
              onPaneClick={() => setSelectedId(null)}
              fitView
              fitViewOptions={{ padding: 0.2 }}
              deleteKeyCode={["Backspace", "Delete"]}
              defaultEdgeOptions={{ type: "smoothstep" }}
              proOptions={{ hideAttribution: true }}
            >
              <Background color="#29394f" gap={21} size={1} />
              <Controls />
              <MiniMap nodeColor={(node) => kindMeta[(node.data as BuilderNodeData).kind]?.color === "node-action" ? "#22d3ee" : "#526881"} maskColor="rgba(5, 14, 29, .72)" />
            </ReactFlow>
          </div>
          <footer className="canvas-footer"><span><span className="legend-dot legend-blue" />Trigger</span><span><span className="legend-dot legend-cyan" />Action</span><span><span className="legend-dot legend-purple" />Control flow</span><span className="canvas-hint">Drag from a node handle to connect steps</span></footer>
        </section>
        <aside className="config-panel">
          {selectedId === "trigger" ? (
            <div className="config-content"><div className="config-header"><span className="config-icon node-trigger"><WorkflowIcon size={17} /></span><div><small>TRIGGER CONFIG</small><h2>Workflow trigger</h2></div></div><p className="config-description">Choose how this workflow will begin. Schedules are managed after publishing.</p><label className="field-label">Trigger type<select value={trigger} onChange={(event) => setTrigger(event.target.value as TriggerType)}><option value="manual">Manual</option><option value="schedule">Schedule</option><option value="webhook">Webhook</option><option value="event">Event</option></select></label><label className="field-label">Workflow description<textarea value={description} onChange={(event) => setDescription(event.target.value)} maxLength={5000} rows={5} placeholder="What does this workflow do?" /></label><div className="config-tip"><ShieldCheck size={15} />Workflows run only after you publish them.</div></div>
          ) : selectedNode ? <NodeConfiguration node={selectedNode} tools={availableTools} update={updateSelected} remove={removeSelected} /> : (
            <div className="config-empty"><span className="config-empty-icon"><GitBranch size={19} /></span><h3>Workflow settings</h3><p>Select a node on the canvas to edit its configuration, or add a step from the left panel.</p><label className="field-label">Workflow description<textarea value={description} onChange={(event) => setDescription(event.target.value)} rows={4} maxLength={5000} placeholder="Add context for your workflow" /></label><div className="version-info"><span>Current version</span><strong>v{workflow?.current_version ?? "-"}</strong></div></div>
          )}
          {validation.length > 0 && <div className="validation-box" role="alert"><strong>Needs attention</strong>{validation.map((item, index) => <p key={index}>- {item}</p>)}</div>}
        </aside>
      </div>
      {workflow?.is_published && <div className="publish-notice"><ShieldCheck size={16} />Published version {workflow.published_version} stays immutable. Saving creates a new draft version.</div>}
    </div>
  );
}

function PaletteButton({ kind, onClick, disabled = false }: { kind: CanvasKind; onClick: () => void; disabled?: boolean }) {
  const meta = kindMeta[kind];
  const Icon = meta.icon;
  return <button type="button" className="palette-item" onClick={onClick} disabled={disabled}><span className={meta.color}><Icon size={16} /></span><div><strong>{meta.label}</strong><small>{kind === "agent" ? "Safe tool action" : kind === "validation" ? "Condition branch" : kind === "end" ? "Visual marker" : kind === "notification" ? "Notification draft" : `Add ${meta.label.toLowerCase()}`}</small></div><Plus size={14} /></button>;
}

function NodeConfiguration({ node, tools, update, remove }: { node: FlowNode; tools: Tool[]; update: (patch: Partial<BuilderNodeData>) => void; remove: () => void }) {
  const data = node.data;
  const [inputsJson, setInputsJson] = useState(JSON.stringify(data.inputs ?? {}, null, 2));
  const [inputsError, setInputsError] = useState("");
  useEffect(() => setInputsJson(JSON.stringify(data.inputs ?? {}, null, 2)), [node.id]);
  function updateInputs(value: string) {
    setInputsJson(value);
    try {
      const parsed: unknown = JSON.parse(value);
      if (!isJsonObject(parsed)) throw new Error("Inputs must be a JSON object.");
      update({ inputs: parsed, config_error: undefined });
      setInputsError("");
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "Invalid JSON.";
      setInputsError(message);
      update({ config_error: message });
    }
  }
  if (data.kind === "end") {
    return <div className="config-content"><div className="config-header"><span className={`config-icon ${kindMeta.end.color}`}><Check size={17} /></span><div><small>VISUAL MARKER</small><h2>End node</h2></div></div><p className="config-description">This marks a visual endpoint only. The backend does not persist an explicit end step; a workflow completes when no runnable steps remain.</p><label className="field-label">Label<input value={data.label} onChange={(event) => update({ label: event.target.value })} maxLength={120} /></label><button type="button" className="button button-danger button-wide" onClick={remove}><Trash2 size={15} />Remove marker</button></div>;
  }
  return (
    <div className="config-content">
      <div className="config-header"><span className={`config-icon ${kindMeta[data.kind].color}`}>{(() => { const Icon = kindMeta[data.kind].icon; return <Icon size={17} />; })()}</span><div><small>{kindMeta[data.kind].label.toUpperCase()} CONFIG</small><h2>Configure step</h2></div></div>
      <label className="field-label">Step name<input value={data.label} onChange={(event) => update({ label: event.target.value })} maxLength={120} /></label>
      {(data.kind === "action" || data.kind === "agent") && <>
        <label className="field-label">{data.kind === "agent" ? "Safe tool for this task" : "Tool"}<select value={data.tool ?? ""} onChange={(event) => update({ tool: event.target.value })}><option value="">Select an available tool</option>{tools.map((tool) => <option key={tool.name} value={tool.name}>{tool.name} | {tool.risk_classification}</option>)}</select></label>
        {data.kind === "agent" && <div className="config-tip"><Bot size={15} />This node calls a registered safe tool. It does not invoke agent orchestration.</div>}
        {data.tool && <p className="tool-description">{tools.find((tool) => tool.name === data.tool)?.description}</p>}
        {data.tool && <details className="tool-schema"><summary>View required input schema</summary><pre>{JSON.stringify(tools.find((tool) => tool.name === data.tool)?.input_schema ?? {}, null, 2)}</pre></details>}
      </>}
      {(data.kind === "action" || data.kind === "agent" || data.kind === "notification") && <>
        <label className="field-label">Inputs (JSON)<textarea className="code-input" value={inputsJson} onChange={(event) => updateInputs(event.target.value)} rows={8} spellCheck={false} /></label>
        {inputsError && <p className="inline-error" role="alert">{inputsError}</p>}
      </>}
      {(data.kind === "condition" || data.kind === "validation") && <>
        <label className="field-label">Branch condition<input value={data.condition ?? ""} onChange={(event) => update({ condition: event.target.value })} placeholder="{{trigger.status}} == &quot;ready&quot;" /></label>
        <p className="field-help">Supported format: {"{{trigger.path}}"} or {"{{steps.step-id.output.path}}"}, followed by ==, !=, &gt;, &lt;, contains, or is_empty.</p>
        <div className="config-tip"><GitBranch size={15} />Connect this node to one or more downstream steps. Each connection uses this condition.</div>
      </>}
      {data.kind === "delay" && <label className="field-label">Wait duration (seconds)<input type="number" min={0} max={86400} value={data.seconds ?? 30} onChange={(event) => update({ seconds: Number(event.target.value) })} /></label>}
      {data.kind === "approval" && <label className="field-label">Approval reason<textarea value={data.reason ?? ""} onChange={(event) => update({ reason: event.target.value })} rows={4} maxLength={500} placeholder="Why is a human approval required?" /></label>}
      {data.kind === "notification" && <div className="config-tip"><ShieldCheck size={15} />Notifications create internal drafts; this does not send email or messages.</div>}
      <div className="node-config-foot"><span>Node ID <code>{node.id}</code></span><button type="button" className="button button-danger button-wide" onClick={remove}><Trash2 size={15} />Delete step</button></div>
    </div>
  );
}
