import {useQuery} from "@tanstack/react-query";
import {Box, ChevronDown, DatabaseZap, RefreshCw, Search, TriangleAlert} from "lucide-react";
import {useMemo, useState} from "react";
import type {components} from "../../api/generated";
import {api, unwrap} from "../../api/client";
import {Badge} from "../../components/ui/badge";
import {Button} from "../../components/ui/button";
import {Field, Input} from "../../components/ui/field";

type Environment = components["schemas"]["DiscoveryEnvironment"];
type ServiceList = components["schemas"]["KubernetesServiceList"];
type ServiceDetail = components["schemas"]["KubernetesServiceDetail"];
type Snapshot = components["schemas"]["KubernetesEndpointSnapshot"];
type FormObject = Record<string, unknown>;

export function KubernetesSnapshot({value, onChange}: {value: FormObject; onChange: (value: FormObject) => void}) {
  const environment = useQuery({
    queryKey: ["discovery", "environment"],
    queryFn: async () => unwrap<Environment>(await api.GET("/disco/environment")),
    staleTime: 15_000,
  });
  const [expanded, setExpanded] = useState(false);
  const [namespace, setNamespace] = useState("");
  const [keyword, setKeyword] = useState("");
  const [selectedService, setSelectedService] = useState("");
  const [selectedPort, setSelectedPort] = useState("");

  const services = useQuery({
    queryKey: ["discovery", "services", namespace, keyword],
    queryFn: async () => unwrap<ServiceList>(await api.GET("/disco/k8s/services", {params: {query: {namespace: namespace || undefined, q: keyword || undefined, limit: 50}}})),
    enabled: expanded && environment.data?.state === "active",
    staleTime: 10_000,
  });
  const [serviceNamespace, serviceName] = selectedService.split("/", 2);
  const detail = useQuery({
    queryKey: ["discovery", "service", serviceNamespace, serviceName],
    queryFn: async () => unwrap<ServiceDetail>(await api.GET("/disco/k8s/services/{namespace}/{name}", {params: {path: {namespace: serviceNamespace, name: serviceName}}})),
    enabled: Boolean(serviceNamespace && serviceName),
    staleTime: 5_000,
  });
  const snapshot = useMemo(() => detail.data?.snapshots.find((item) => String(item.port.port) === selectedPort), [detail.data, selectedPort]);
  const namespaceOptions = environment.data?.namespaces ?? [];

  if (environment.isPending || environment.isError || environment.data?.state === "disabled") return null;

  const degraded = environment.data.state === "degraded";
  return <section className="mb-6 border border-line bg-ink/[.025]">
    <button type="button" className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left hover:bg-white/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-inset sm:px-5" onClick={() => setExpanded((current) => !current)} aria-expanded={expanded}>
      <span className="grid h-9 w-9 shrink-0 place-items-center border border-line bg-paper text-signal"><DatabaseZap size={17} /></span>
      <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-ink">Snapshot a Kubernetes Service</span><span className="mt-0.5 block text-xs leading-5 text-muted">Copy its current ready endpoints into this Upstream. The saved configuration stays platform-neutral.</span></span>
      <Badge tone={degraded ? "warning" : "healthy"}>{environment.data.state}</Badge>
      <ChevronDown size={16} className={`shrink-0 transition-transform duration-200 ${expanded ? "rotate-180" : ""}`} />
    </button>
    {expanded ? <div className="border-t border-line px-4 py-5 sm:px-5">
      {degraded ? <div className="flex items-start gap-3 border border-signal/40 bg-signal/10 p-4 text-sm text-[#7f2b18]" role="status"><TriangleAlert className="mt-0.5 shrink-0" size={16} /><div className="min-w-0 flex-1"><p className="font-semibold">Kubernetes discovery is temporarily unavailable.</p><p className="mt-1 text-xs leading-5">{environment.data.message || "The local cache is reconnecting. Existing Upstream fields remain editable."}</p></div><Button type="button" variant="ghost" size="sm" onClick={() => void environment.refetch()}><RefreshCw size={14} /> Retry</Button></div> : <>
        <div className="grid gap-4 md:grid-cols-[minmax(150px,.55fr)_minmax(220px,1fr)]">
          <Field label="Namespace" hint="Limit results before searching."><select aria-label="Namespace" className="min-h-11 w-full border border-line bg-white/65 px-3 text-sm text-ink" value={namespace} onChange={(event) => { setNamespace(event.target.value); resetSelection(setSelectedService, setSelectedPort); }}><option value="">All discovered namespaces</option>{namespaceOptions.map((item) => <option key={item} value={item}>{item}</option>)}</select></Field>
          <Field label="Service search" hint="Matches Service name or namespace/name."><div className="relative"><Search className="pointer-events-none absolute left-3 top-3.5 text-muted" size={15} /><Input className="pl-9" value={keyword} onChange={(event) => { setKeyword(event.target.value); resetSelection(setSelectedService, setSelectedPort); }} placeholder="Search services" /></div></Field>
        </div>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <Field label="Service" hint={services.isFetching ? "Refreshing the local discovery cache…" : `${services.data?.total ?? 0} candidates`}><select aria-label="Service" className="min-h-11 w-full border border-line bg-white/65 px-3 text-sm text-ink" value={selectedService} disabled={services.isPending || services.isError} onChange={(event) => { setSelectedService(event.target.value); setSelectedPort(""); }}><option value="">Choose a Service</option>{services.data?.items.map((item) => <option key={`${item.namespace}/${item.name}`} value={`${item.namespace}/${item.name}`}>{item.namespace}/{item.name} · {item.readyEndpoints} ready</option>)}</select></Field>
          <Field label="Service port" hint={detail.data?.headless ? "Headless Service · EndpointSlice addresses" : "EndpointSlice target ports are resolved by the gateway."}><select aria-label="Service port" className="min-h-11 w-full border border-line bg-white/65 px-3 text-sm text-ink" value={selectedPort} disabled={!detail.data || detail.isFetching} onChange={(event) => setSelectedPort(event.target.value)}><option value="">Choose a port</option>{detail.data?.snapshots.map((item) => <option key={`${item.port.name}-${item.port.port}`} value={String(item.port.port)}>{portLabel(item)} · {item.endpoints.length} ready endpoints</option>)}</select></Field>
        </div>
        {services.isError || detail.isError ? <p className="mt-4 text-sm text-red-800" role="alert">The discovery cache could not be queried. Retry after the environment returns active.</p> : null}
        {snapshot ? <SnapshotPreview snapshot={snapshot} service={selectedService} apply={() => { onChange(applyKubernetesSnapshot(value, snapshot)); setExpanded(false); }} /> : null}
      </>}
    </div> : null}
  </section>;
}

function SnapshotPreview({snapshot, service, apply}: {snapshot: Snapshot; service: string; apply: () => void}) {
  return <div className="mt-5 border-t border-line pt-5"><div className="flex flex-wrap items-start justify-between gap-4"><div><p className="flex items-center gap-2 text-sm font-semibold"><Box size={15} /> Ready endpoint snapshot</p><p className="mt-1 max-w-2xl text-xs leading-5 text-muted">Applying replaces the current endpoint source with {snapshot.endpoints.length} static address{snapshot.endpoints.length === 1 ? "" : "es"} from <span className="font-mono">{service}:{snapshot.port.port}</span>. Future Kubernetes changes are not followed.</p></div><Button type="button" onClick={apply} disabled={snapshot.endpoints.length === 0}>Use {snapshot.endpoints.length} endpoints</Button></div>{snapshot.endpoints.length ? <div className="mt-4 flex max-h-28 flex-wrap gap-2 overflow-auto">{snapshot.endpoints.map((endpoint) => <span key={`${endpoint.address}:${endpoint.port}`} className="border border-line bg-paper px-2 py-1 font-mono text-[.68rem] text-muted">{endpoint.address}:{endpoint.port}</span>)}</div> : <div className="mt-4 flex items-start gap-3 border border-signal/40 bg-signal/10 p-3 text-xs leading-5 text-[#7f2b18]"><TriangleAlert className="mt-0.5 shrink-0" size={15} />This Service has no ready endpoints on the selected port. Nothing can be applied yet.</div>}</div>;
}

function portLabel(snapshot: Snapshot) {
  return snapshot.port.name ? `${snapshot.port.name} · ${snapshot.port.port}/${snapshot.port.protocol}` : `${snapshot.port.port}/${snapshot.port.protocol}`;
}

function resetSelection(setService: (value: string) => void, setPort: (value: string) => void) {
  setService("");
  setPort("");
}

export function applyKubernetesSnapshot(value: FormObject, snapshot: Snapshot): FormObject {
  const spec = isRecord(value.spec) ? {...value.spec} : {};
  delete spec.dns;
  delete spec.kubernetesService;
  spec.endpoints = snapshot.endpoints.map((endpoint) => ({address: endpoint.address, port: endpoint.port}));
  return {...value, spec};
}

function isRecord(value: unknown): value is FormObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
