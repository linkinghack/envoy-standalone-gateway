package state

import (
	"encoding/json"
	"fmt"
	"net/url"
	"slices"
	"sort"
	"strings"

	adminv3 "github.com/envoyproxy/go-control-plane/envoy/admin/v3"
	corev3 "github.com/envoyproxy/go-control-plane/envoy/config/core/v3"
	listenerv3 "github.com/envoyproxy/go-control-plane/envoy/config/listener/v3"
	routev3 "github.com/envoyproxy/go-control-plane/envoy/config/route/v3"
	hcmv3 "github.com/envoyproxy/go-control-plane/envoy/extensions/filters/network/http_connection_manager/v3"
	tcpproxyv3 "github.com/envoyproxy/go-control-plane/envoy/extensions/filters/network/tcp_proxy/v3"
	udpproxyv3 "github.com/envoyproxy/go-control-plane/envoy/extensions/filters/udp/udp_proxy/v3"
	matcherv3 "github.com/envoyproxy/go-control-plane/envoy/type/matcher/v3"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoregistry"
	"google.golang.org/protobuf/types/known/anypb"
	"google.golang.org/protobuf/types/known/emptypb"
)

// TrafficTopology is a normalized, read-only view of one observed Envoy
// configuration snapshot. It is intentionally independent from the editable
// protocol graph: every node and edge below is evidence extracted from Envoy.
type TrafficTopology struct {
	Nodes    []TopologyNode    `json:"nodes"`
	Edges    []TopologyEdge    `json:"edges"`
	Warnings []TopologyWarning `json:"warnings,omitempty"`
}

// MetricRef reserves a stable join point for semantic Envoy metrics.
type MetricRef struct {
	Dimension string `json:"dimension"`
	Name      string `json:"name"`
}

// TopologyNode is one materialized resource instance in the traffic graph.
type TopologyNode struct {
	ID           string          `json:"id"`
	Kind         string          `json:"kind"`
	Name         string          `json:"name"`
	ResourcePath string          `json:"resourcePath,omitempty"`
	Owner        *ObjectRef      `json:"owner,omitempty"`
	Summary      string          `json:"summary,omitempty"`
	Protocol     string          `json:"protocol,omitempty"`
	Health       string          `json:"health,omitempty"`
	MetricRefs   []MetricRef     `json:"metricRefs,omitempty"`
	Endpoints    []EndpointState `json:"endpoints,omitempty"`
}

// TopologyRouteMatch contains the actual match Envoy evaluates on a traffic
// edge. Summary is compact display text; AriaLabel is its unabbreviated form.
type TopologyRouteMatch struct {
	Hostnames   []string `json:"hostnames,omitempty"`
	SNI         []string `json:"sni,omitempty"`
	Methods     []string `json:"methods,omitempty"`
	PathType    string   `json:"pathType,omitempty"`
	Path        string   `json:"path,omitempty"`
	Headers     []string `json:"headers,omitempty"`
	QueryParams []string `json:"queryParams,omitempty"`
	Priority    int      `json:"priority"`
	Summary     string   `json:"summary"`
	AriaLabel   string   `json:"ariaLabel"`
}

// TopologyEdge is a directed observed traffic relationship.
type TopologyEdge struct {
	ID     string              `json:"id"`
	Source string              `json:"source"`
	Target string              `json:"target"`
	Kind   string              `json:"kind"`
	Match  *TopologyRouteMatch `json:"match,omitempty"`
	Weight *uint32             `json:"weight,omitempty"`
}

// TopologyWarning records one unsupported or malformed fragment without
// invalidating the remainder of the snapshot.
type TopologyWarning struct {
	ResourcePath string `json:"resourcePath,omitempty"`
	Message      string `json:"message"`
}

type topologyBuilder struct {
	nodes       map[string]TopologyNode
	edges       map[string]TopologyEdge
	warnings    []TopologyWarning
	rdsBindings map[string][]listenerBinding
	routes      map[string]*routev3.RouteConfiguration
}

type listenerBinding struct {
	listenerID string
	sni        []string
}

func parseTrafficTopology(dumpBody, clusterBody []byte) TrafficTopology {
	b := &topologyBuilder{
		nodes:       map[string]TopologyNode{},
		edges:       map[string]TopologyEdge{},
		rdsBindings: map[string][]listenerBinding{},
		routes:      map[string]*routev3.RouteConfiguration{},
	}
	b.parseConfigDump(dumpBody)
	b.materializeRoutes()
	b.materializeClusters(parseClusters(clusterBody))
	return b.finish()
}

func (b *topologyBuilder) parseConfigDump(body []byte) {
	var envelope struct {
		Configs []json.RawMessage `json:"configs"`
	}
	if err := json.Unmarshal(body, &envelope); err != nil {
		b.warn("config_dump", "cannot decode Envoy config dump: "+err.Error())
		return
	}
	for index, raw := range envelope.Configs {
		var header struct {
			Type string `json:"@type"`
		}
		path := fmt.Sprintf("config_dump.configs[%d]", index)
		if err := json.Unmarshal(raw, &header); err != nil {
			b.warn(path, "cannot inspect config dump entry: "+err.Error())
			continue
		}
		switch {
		case strings.HasSuffix(header.Type, ".ListenersConfigDump"):
			raw = b.sanitizeUnknownAny(raw, path)
			var dump adminv3.ListenersConfigDump
			if err := unmarshalConfigDump(raw, &dump); err != nil {
				b.warn(path, "cannot decode listener config dump: "+err.Error())
				continue
			}
			for i, item := range dump.GetDynamicListeners() {
				if item.GetActiveState() == nil {
					continue
				}
				b.parseListenerAny(item.GetActiveState().GetListener(), fmt.Sprintf("%s.dynamicListeners[%d]", path, i))
			}
			for i, item := range dump.GetStaticListeners() {
				b.parseListenerAny(item.GetListener(), fmt.Sprintf("%s.staticListeners[%d]", path, i))
			}
		case strings.HasSuffix(header.Type, ".RoutesConfigDump"):
			raw = b.sanitizeUnknownAny(raw, path)
			var dump adminv3.RoutesConfigDump
			if err := unmarshalConfigDump(raw, &dump); err != nil {
				b.warn(path, "cannot decode route config dump: "+err.Error())
				continue
			}
			for i, item := range dump.GetDynamicRouteConfigs() {
				b.parseRouteAny(item.GetRouteConfig(), fmt.Sprintf("%s.dynamicRouteConfigs[%d]", path, i))
			}
			for i, item := range dump.GetStaticRouteConfigs() {
				b.parseRouteAny(item.GetRouteConfig(), fmt.Sprintf("%s.staticRouteConfigs[%d]", path, i))
			}
		case strings.HasSuffix(header.Type, ".BootstrapConfigDump"):
			raw = b.sanitizeUnknownAny(raw, path)
			var dump adminv3.BootstrapConfigDump
			if err := unmarshalConfigDump(raw, &dump); err != nil {
				b.warn(path, "cannot decode bootstrap config dump: "+err.Error())
				continue
			}
			static := dump.GetBootstrap().GetStaticResources()
			for i, listener := range static.GetListeners() {
				b.parseListener(listener, fmt.Sprintf("%s.bootstrap.staticResources.listeners[%d]", path, i))
			}
			for _, cluster := range static.GetClusters() {
				b.ensureCluster(cluster.GetName())
			}
		default:
			if header.Type == "" {
				b.warn(path, "config dump entry is missing @type")
			} else {
				b.warn(path, "unsupported config dump type "+header.Type)
			}
		}
	}
}

func (b *topologyBuilder) sanitizeUnknownAny(raw json.RawMessage, rootPath string) json.RawMessage {
	// Keep the surrounding listener/route when Envoy reports an extension whose
	// protobuf descriptor is not linked into this binary. Replacing only that
	// Any payload with Empty lets the typed parent decode; the filter name still
	// remains available for an explicit unsupported-fragment warning.
	_ = (&emptypb.Empty{}).ProtoReflect()
	var value any
	if err := json.Unmarshal(raw, &value); err != nil {
		return raw
	}
	var walk func(any, string)
	walk = func(current any, path string) {
		switch item := current.(type) {
		case map[string]any:
			if typeURL, ok := item["@type"].(string); ok && typeURL != "" {
				if _, err := protoregistry.GlobalTypes.FindMessageByURL(typeURL); err != nil {
					for key := range item {
						delete(item, key)
					}
					item["@type"] = "type.googleapis.com/google.protobuf.Empty"
					b.warn(path, "unsupported Any type "+typeURL)
					return
				}
			}
			for key, child := range item {
				walk(child, path+"."+key)
			}
		case []any:
			for index, child := range item {
				walk(child, fmt.Sprintf("%s[%d]", path, index))
			}
		}
	}
	walk(value, rootPath)
	sanitized, err := json.Marshal(value)
	if err != nil {
		return raw
	}
	return sanitized
}

func (b *topologyBuilder) parseListenerAny(resource *anypb.Any, path string) {
	if resource == nil {
		b.warn(path, "listener resource is empty")
		return
	}
	var listener listenerv3.Listener
	if err := resource.UnmarshalTo(&listener); err != nil {
		b.warn(path, "cannot decode listener resource: "+err.Error())
		return
	}
	b.parseListener(&listener, path)
}

func (b *topologyBuilder) parseRouteAny(resource *anypb.Any, path string) {
	if resource == nil {
		b.warn(path, "route configuration resource is empty")
		return
	}
	var route routev3.RouteConfiguration
	if err := resource.UnmarshalTo(&route); err != nil {
		b.warn(path, "cannot decode route configuration: "+err.Error())
		return
	}
	if route.GetName() == "" {
		b.warn(path, "route configuration has no name")
		return
	}
	b.routes[route.GetName()] = proto.Clone(&route).(*routev3.RouteConfiguration)
}

func (b *topologyBuilder) parseListener(listener *listenerv3.Listener, path string) {
	if listener == nil || listener.GetName() == "" {
		b.warn(path, "listener has no name")
		return
	}
	listenerID := topologyID("listener", listener.GetName())
	b.addNode(TopologyNode{
		ID: listenerID, Kind: "listener", Name: listener.GetName(), ResourcePath: path,
		Owner: resolveOwner(listener.GetName()), Summary: protoAddress(listener.GetAddress()),
		MetricRefs: []MetricRef{{Dimension: "listener", Name: listener.GetName()}},
	})
	protocol := ""
	for chainIndex, chain := range listener.GetFilterChains() {
		sni := append([]string(nil), chain.GetFilterChainMatch().GetServerNames()...)
		for filterIndex, filter := range chain.GetFilters() {
			filterPath := fmt.Sprintf("%s.filterChains[%d].filters[%d]", path, chainIndex, filterIndex)
			switch filter.GetName() {
			case "envoy.filters.network.http_connection_manager":
				protocol = "HTTP"
				if transport := chain.GetTransportSocket(); transport != nil && strings.Contains(strings.ToLower(transport.GetName()), "tls") {
					protocol = "HTTPS"
				}
				var hcm hcmv3.HttpConnectionManager
				if err := unmarshalTypedConfig(filter.GetTypedConfig(), &hcm); err != nil {
					b.warn(filterPath, "cannot decode HTTP connection manager: "+err.Error())
					continue
				}
				switch spec := hcm.GetRouteSpecifier().(type) {
				case *hcmv3.HttpConnectionManager_Rds:
					name := spec.Rds.GetRouteConfigName()
					if name == "" {
						b.warn(filterPath, "RDS reference has no route config name")
						continue
					}
					b.addRDSBinding(name, listenerBinding{listenerID: listenerID, sni: sni})
				case *hcmv3.HttpConnectionManager_RouteConfig:
					name := spec.RouteConfig.GetName()
					if name == "" {
						name = listener.GetName() + "/inline"
						spec.RouteConfig.Name = name
					}
					b.routes[name] = proto.Clone(spec.RouteConfig).(*routev3.RouteConfiguration)
					b.addRDSBinding(name, listenerBinding{listenerID: listenerID, sni: sni})
				default:
					b.warn(filterPath, "HTTP connection manager has no RDS or inline route configuration")
				}
			case "envoy.filters.network.tcp_proxy":
				protocol = "TCP"
				if len(sni) > 0 {
					protocol = "TLS"
				}
				var tcp tcpproxyv3.TcpProxy
				if err := unmarshalTypedConfig(filter.GetTypedConfig(), &tcp); err != nil {
					b.warn(filterPath, "cannot decode TCP proxy: "+err.Error())
					continue
				}
				b.materializeL4(listenerID, listener.GetName(), tcp.GetStatPrefix(), filterPath, sni, tcp.GetCluster(), tcp.GetWeightedClusters())
			default:
				b.warn(filterPath, "unsupported network filter "+filter.GetName())
			}
		}
	}
	for filterIndex, filter := range listener.GetListenerFilters() {
		if filter.GetName() != "envoy.filters.udp_listener.udp_proxy" {
			continue
		}
		protocol = "UDP"
		filterPath := fmt.Sprintf("%s.listenerFilters[%d]", path, filterIndex)
		var udp udpproxyv3.UdpProxyConfig
		if err := unmarshalTypedConfig(filter.GetTypedConfig(), &udp); err != nil {
			b.warn(filterPath, "cannot decode UDP proxy: "+err.Error())
			continue
		}
		b.materializeL4(listenerID, listener.GetName(), udp.GetStatPrefix(), filterPath, nil, udpClusterName(&udp), nil)
	}
	node := b.nodes[listenerID]
	node.Protocol = protocol
	b.nodes[listenerID] = node
}

// udpClusterName preserves support for Envoy's legacy single-cluster UDP route
// specifier. Matcher-based UDP routing cannot be represented as one topology
// edge and is handled as partial evidence elsewhere.
//
//nolint:staticcheck // GetCluster is deprecated upstream but remains in supported Envoy dumps.
func udpClusterName(config *udpproxyv3.UdpProxyConfig) string {
	return config.GetCluster()
}

func (b *topologyBuilder) addRDSBinding(name string, binding listenerBinding) {
	for _, existing := range b.rdsBindings[name] {
		if existing.listenerID == binding.listenerID && slices.Equal(existing.sni, binding.sni) {
			return
		}
	}
	b.rdsBindings[name] = append(b.rdsBindings[name], binding)
}

func (b *topologyBuilder) materializeL4(listenerID, listenerName, statPrefix, path string, sni []string, cluster string, weighted *tcpproxyv3.TcpProxy_WeightedCluster) {
	instanceName := statPrefix
	if instanceName == "" {
		instanceName = path
	}
	routeID := topologyID("route", listenerName, instanceName)
	match := newTopologyMatch(nil, nil, sni, 0)
	metricRefs := []MetricRef(nil)
	if statPrefix != "" {
		metricRefs = []MetricRef{{Dimension: "route", Name: statPrefix}}
	}
	b.addNode(TopologyNode{
		ID: routeID, Kind: "route", Name: firstNonEmpty(statPrefix, "L4 forward"),
		ResourcePath: path, Owner: routeOwner(statPrefix), MetricRefs: metricRefs,
	})
	b.addEdge(TopologyEdge{ID: topologyID("edge", listenerID, routeID), Source: listenerID, Target: routeID, Kind: "traffic", Match: &match})
	if cluster != "" {
		b.addBackendEdge(routeID, cluster, nil)
	}
	if weighted != nil {
		for _, item := range weighted.GetClusters() {
			weight := item.GetWeight()
			b.addBackendEdge(routeID, item.GetName(), &weight)
		}
	}
	if cluster == "" && weighted == nil {
		b.warn(path, "L4 proxy has no supported cluster target")
	}
}

func (b *topologyBuilder) materializeRoutes() {
	names := make([]string, 0, len(b.routes))
	for name := range b.routes {
		names = append(names, name)
	}
	sort.Strings(names)
	for _, name := range names {
		rc := b.routes[name]
		bindings := b.rdsBindings[name]
		if len(bindings) == 0 {
			bindings = []listenerBinding{{}}
		}
		for bindingIndex, binding := range bindings {
			for vhostIndex, vhost := range rc.GetVirtualHosts() {
				vhostID := topologyID("virtual_host", name, fmt.Sprint(bindingIndex), fmt.Sprint(vhostIndex))
				b.addNode(TopologyNode{
					ID: vhostID, Kind: "virtual_host", Name: vhost.GetName(),
					ResourcePath: fmt.Sprintf("routeConfigs[%s].virtualHosts[%d]", name, vhostIndex),
					Owner:        resolveOwner(vhost.GetName()), Summary: strings.Join(vhost.GetDomains(), ", "),
				})
				if binding.listenerID != "" {
					hostMatch := newTopologyMatch(nil, vhost.GetDomains(), binding.sni, 0)
					b.addEdge(TopologyEdge{
						ID: topologyID("edge", binding.listenerID, vhostID), Source: binding.listenerID,
						Target: vhostID, Kind: "host", Match: &hostMatch,
					})
				}
				for routeIndex, route := range vhost.GetRoutes() {
					b.materializeHTTPRoute(name, bindingIndex, vhostIndex, routeIndex, vhostID, vhost.GetDomains(), binding.sni, route)
				}
			}
		}
	}
}

func (b *topologyBuilder) materializeHTTPRoute(rcName string, bindingIndex, vhostIndex, routeIndex int, vhostID string, hostnames, sni []string, route *routev3.Route) {
	path := fmt.Sprintf("routeConfigs[%s].virtualHosts[%d].routes[%d]", rcName, vhostIndex, routeIndex)
	routeID := topologyID("route", rcName, fmt.Sprint(bindingIndex), fmt.Sprint(vhostIndex), fmt.Sprint(routeIndex))
	name := route.GetName()
	if name == "" {
		name = route.GetStatPrefix()
	}
	if name == "" {
		name = fmt.Sprintf("route %d", routeIndex+1)
	}
	metricRefs := []MetricRef(nil)
	if route.GetStatPrefix() != "" {
		metricRefs = []MetricRef{{Dimension: "route", Name: route.GetStatPrefix()}}
	}
	match := newTopologyMatch(route.GetMatch(), hostnames, sni, routeIndex)
	b.addNode(TopologyNode{
		ID: routeID, Kind: "route", Name: name, ResourcePath: path,
		Owner: routeOwner(route.GetStatPrefix()), Summary: match.Summary, MetricRefs: metricRefs,
	})
	b.addEdge(TopologyEdge{
		ID: topologyID("edge", vhostID, routeID), Source: vhostID, Target: routeID,
		Kind: "route", Match: &match,
	})

	switch {
	case route.GetRoute() != nil:
		action := route.GetRoute()
		switch {
		case action.GetCluster() != "":
			b.addBackendEdge(routeID, action.GetCluster(), nil)
		case action.GetWeightedClusters() != nil:
			for _, cluster := range action.GetWeightedClusters().GetClusters() {
				weight := cluster.GetWeight().GetValue()
				b.addBackendEdge(routeID, cluster.GetName(), &weight)
			}
		case action.GetClusterHeader() != "":
			b.terminal(routeID, path+".route.clusterHeader", "dynamic_cluster", "cluster selected from header "+action.GetClusterHeader())
		default:
			b.warn(path+".route", "route action has no supported cluster target")
		}
	case route.GetRedirect() != nil:
		redirect := route.GetRedirect()
		summary := redirect.GetResponseCode().String()
		if host := redirect.GetHostRedirect(); host != "" {
			summary += " to " + host
		}
		b.terminal(routeID, path+".redirect", "redirect", summary)
	case route.GetDirectResponse() != nil:
		b.terminal(routeID, path+".directResponse", "direct_response", fmt.Sprintf("HTTP %d", route.GetDirectResponse().GetStatus()))
	default:
		b.warn(path, "route has no supported terminal action")
	}
}

func (b *topologyBuilder) materializeClusters(clusters []ClusterState) {
	for _, cluster := range clusters {
		clusterID := b.ensureCluster(cluster.Name)
		node := b.nodes[clusterID]
		node.Owner = cluster.Owner
		node.Endpoints = append([]EndpointState(nil), cluster.Endpoints...)
		node.Summary = fmt.Sprintf("%d endpoints", len(cluster.Endpoints))
		node.Health = aggregateEndpointHealth(cluster.Endpoints)
		b.nodes[clusterID] = node
		for index, endpoint := range cluster.Endpoints {
			endpointID := topologyID("endpoint", cluster.Name, endpoint.Address, fmt.Sprint(endpoint.Port), fmt.Sprint(index))
			b.addNode(TopologyNode{
				ID: endpointID, Kind: "endpoint", Name: fmt.Sprintf("%s:%d", endpoint.Address, endpoint.Port),
				ResourcePath: fmt.Sprintf("clusters[%s].endpoints[%d]", cluster.Name, index),
				Summary:      endpoint.Health, Health: endpoint.Health,
			})
			b.addEdge(TopologyEdge{
				ID: topologyID("edge", clusterID, endpointID), Source: clusterID,
				Target: endpointID, Kind: "endpoint",
			})
		}
	}
}

func (b *topologyBuilder) ensureCluster(name string) string {
	if name == "" {
		name = "(unknown)"
	}
	id := topologyID("cluster", name)
	if _, exists := b.nodes[id]; !exists {
		b.addNode(TopologyNode{
			ID: id, Kind: "cluster", Name: name, Owner: resolveOwner(name),
			MetricRefs: []MetricRef{{Dimension: "cluster", Name: name}},
		})
	}
	return id
}

func (b *topologyBuilder) addBackendEdge(routeID, cluster string, weight *uint32) {
	clusterID := b.ensureCluster(cluster)
	b.addEdge(TopologyEdge{
		ID:     topologyID("edge", routeID, clusterID, fmt.Sprint(valueOrZero(weight))),
		Source: routeID, Target: clusterID, Kind: "backend", Weight: weight,
	})
}

func (b *topologyBuilder) terminal(routeID, path, action, summary string) {
	id := topologyID("terminal", routeID, action)
	b.addNode(TopologyNode{ID: id, Kind: "terminal", Name: action, ResourcePath: path, Summary: summary})
	b.addEdge(TopologyEdge{ID: topologyID("edge", routeID, id), Source: routeID, Target: id, Kind: action})
}

func (b *topologyBuilder) addNode(node TopologyNode) {
	if existing, ok := b.nodes[node.ID]; ok {
		if existing.ResourcePath == "" {
			existing.ResourcePath = node.ResourcePath
		}
		if existing.Summary == "" {
			existing.Summary = node.Summary
		}
		if existing.Owner == nil {
			existing.Owner = node.Owner
		}
		if len(existing.MetricRefs) == 0 {
			existing.MetricRefs = node.MetricRefs
		}
		b.nodes[node.ID] = existing
		return
	}
	b.nodes[node.ID] = node
}

func (b *topologyBuilder) addEdge(edge TopologyEdge) {
	b.edges[edge.ID] = edge
}

func (b *topologyBuilder) warn(path, message string) {
	b.warnings = append(b.warnings, TopologyWarning{ResourcePath: path, Message: message})
}

func (b *topologyBuilder) finish() TrafficTopology {
	out := TrafficTopology{
		Nodes: make([]TopologyNode, 0, len(b.nodes)),
		Edges: make([]TopologyEdge, 0, len(b.edges)),
	}
	for _, node := range b.nodes {
		out.Nodes = append(out.Nodes, node)
	}
	for _, edge := range b.edges {
		if _, sourceExists := b.nodes[edge.Source]; !sourceExists {
			b.warn(edge.ID, "edge source is missing")
			continue
		}
		if _, targetExists := b.nodes[edge.Target]; !targetExists {
			b.warn(edge.ID, "edge target is missing")
			continue
		}
		out.Edges = append(out.Edges, edge)
	}
	sort.Slice(out.Nodes, func(i, j int) bool { return out.Nodes[i].ID < out.Nodes[j].ID })
	sort.Slice(out.Edges, func(i, j int) bool { return out.Edges[i].ID < out.Edges[j].ID })
	sort.Slice(b.warnings, func(i, j int) bool {
		if b.warnings[i].ResourcePath != b.warnings[j].ResourcePath {
			return b.warnings[i].ResourcePath < b.warnings[j].ResourcePath
		}
		return b.warnings[i].Message < b.warnings[j].Message
	})
	out.Warnings = b.warnings
	return out
}

func unmarshalTypedConfig(resource *anypb.Any, target proto.Message) error {
	if resource == nil {
		return fmt.Errorf("typed_config is empty")
	}
	return resource.UnmarshalTo(target)
}

func unmarshalConfigDump(raw []byte, target proto.Message) error {
	var resource anypb.Any
	if err := protojson.Unmarshal(raw, &resource); err != nil {
		return err
	}
	return resource.UnmarshalTo(target)
}

func topologyID(kind string, parts ...string) string {
	escaped := make([]string, 0, len(parts))
	for _, part := range parts {
		escaped = append(escaped, url.PathEscape(part))
	}
	return kind + ":" + strings.Join(escaped, ":")
}

func protoAddress(address *corev3.Address) string {
	socket := address.GetSocketAddress()
	if socket == nil {
		return ""
	}
	switch port := socket.GetPortSpecifier().(type) {
	case *corev3.SocketAddress_PortValue:
		return fmt.Sprintf("%s:%d", socket.GetAddress(), port.PortValue)
	case *corev3.SocketAddress_NamedPort:
		return socket.GetAddress() + ":" + port.NamedPort
	default:
		return socket.GetAddress()
	}
}

func routeOwner(statPrefix string) *ObjectRef {
	if !strings.HasPrefix(statPrefix, "rt/") {
		return nil
	}
	name := strings.TrimPrefix(statPrefix, "rt/")
	if slash := strings.IndexByte(name, '/'); slash >= 0 {
		name = name[:slash]
	}
	if name == "" {
		return nil
	}
	return &ObjectRef{Kind: "Route", Name: name}
}

func newTopologyMatch(match *routev3.RouteMatch, hostnames, sni []string, priority int) TopologyRouteMatch {
	out := TopologyRouteMatch{
		Hostnames: append([]string(nil), hostnames...), SNI: append([]string(nil), sni...),
		Priority: priority,
	}
	if match != nil {
		switch spec := match.GetPathSpecifier().(type) {
		case *routev3.RouteMatch_Path:
			out.PathType, out.Path = "exact", spec.Path
		case *routev3.RouteMatch_Prefix:
			out.PathType, out.Path = "prefix", spec.Prefix
		case *routev3.RouteMatch_SafeRegex:
			out.PathType, out.Path = "regex", spec.SafeRegex.GetRegex()
		case *routev3.RouteMatch_PathSeparatedPrefix:
			out.PathType, out.Path = "pathSeparatedPrefix", spec.PathSeparatedPrefix
		}
		for _, header := range match.GetHeaders() {
			value := headerMatcherSummary(header)
			if header.GetName() == ":method" {
				out.Methods = methodsFromMatcher(value)
				continue
			}
			out.Headers = append(out.Headers, header.GetName()+value)
		}
		for _, query := range match.GetQueryParameters() {
			out.QueryParams = append(out.QueryParams, query.GetName()+queryMatcherSummary(query))
		}
	}
	out.Summary, out.AriaLabel = routeMatchLabels(out)
	return out
}

func matcherSummary(matcher *matcherv3.StringMatcher) string {
	if matcher == nil {
		return ""
	}
	switch pattern := matcher.GetMatchPattern().(type) {
	case *matcherv3.StringMatcher_Exact:
		return "=" + pattern.Exact
	case *matcherv3.StringMatcher_Prefix:
		return "^" + pattern.Prefix
	case *matcherv3.StringMatcher_Suffix:
		return "$" + pattern.Suffix
	case *matcherv3.StringMatcher_Contains:
		return "*" + pattern.Contains + "*"
	case *matcherv3.StringMatcher_SafeRegex:
		return "~" + pattern.SafeRegex.GetRegex()
	default:
		return ""
	}
}

func methodsFromMatcher(value string) []string {
	regex := strings.TrimPrefix(value, "~")
	regex = strings.TrimPrefix(regex, "^(?:")
	regex = strings.TrimSuffix(regex, ")$")
	if regex == "" || strings.ContainsAny(regex, "[]+*?{}\\") {
		if value == "" {
			return nil
		}
		return []string{value}
	}
	return strings.Split(regex, "|")
}

//nolint:staticcheck // Legacy match variants remain valid in supported Envoy config dumps.
func headerMatcherSummary(matcher *routev3.HeaderMatcher) string {
	switch spec := matcher.GetHeaderMatchSpecifier().(type) {
	case *routev3.HeaderMatcher_StringMatch:
		return matcherSummary(spec.StringMatch)
	case *routev3.HeaderMatcher_ExactMatch:
		return "=" + spec.ExactMatch
	case *routev3.HeaderMatcher_SafeRegexMatch:
		return "~" + spec.SafeRegexMatch.GetRegex()
	case *routev3.HeaderMatcher_RangeMatch:
		return fmt.Sprintf(" in [%d,%d)", spec.RangeMatch.GetStart(), spec.RangeMatch.GetEnd())
	case *routev3.HeaderMatcher_PresentMatch:
		if spec.PresentMatch {
			return " present"
		}
		return " absent"
	case *routev3.HeaderMatcher_PrefixMatch:
		return "^" + spec.PrefixMatch
	case *routev3.HeaderMatcher_SuffixMatch:
		return "$" + spec.SuffixMatch
	case *routev3.HeaderMatcher_ContainsMatch:
		return "*" + spec.ContainsMatch + "*"
	default:
		return ""
	}
}

func queryMatcherSummary(matcher *routev3.QueryParameterMatcher) string {
	switch spec := matcher.GetQueryParameterMatchSpecifier().(type) {
	case *routev3.QueryParameterMatcher_StringMatch:
		return matcherSummary(spec.StringMatch)
	case *routev3.QueryParameterMatcher_PresentMatch:
		if spec.PresentMatch {
			return " present"
		}
		return " absent"
	default:
		return ""
	}
}

func routeMatchLabels(match TopologyRouteMatch) (string, string) {
	var parts []string
	if len(match.Hostnames) > 0 {
		parts = append(parts, "host "+strings.Join(match.Hostnames, ","))
	}
	if len(match.SNI) > 0 {
		parts = append(parts, "SNI "+strings.Join(match.SNI, ","))
	}
	if len(match.Methods) > 0 {
		parts = append(parts, strings.Join(match.Methods, "|"))
	}
	if match.Path != "" {
		parts = append(parts, match.PathType+" "+match.Path)
	}
	if len(match.Headers) > 0 {
		parts = append(parts, "headers "+strings.Join(match.Headers, ","))
	}
	if len(match.QueryParams) > 0 {
		parts = append(parts, "query "+strings.Join(match.QueryParams, ","))
	}
	if match.Priority > 0 || len(parts) > 0 {
		parts = append([]string{fmt.Sprintf("#%d", match.Priority+1)}, parts...)
	}
	if len(parts) == 0 {
		parts = []string{"all traffic"}
	}
	full := strings.Join(parts, " · ")
	const maxSummary = 96
	summary := full
	if len(summary) > maxSummary {
		summary = summary[:maxSummary-1] + "…"
	}
	return summary, "Route condition: " + full
}

func aggregateEndpointHealth(endpoints []EndpointState) string {
	if len(endpoints) == 0 {
		return "UNKNOWN"
	}
	healthy := 0
	for _, endpoint := range endpoints {
		if endpoint.Health == "HEALTHY" {
			healthy++
		}
	}
	switch {
	case healthy == len(endpoints):
		return "HEALTHY"
	case healthy == 0:
		return "UNHEALTHY"
	default:
		return "DEGRADED"
	}
}

func valueOrZero(value *uint32) uint32 {
	if value == nil {
		return 0
	}
	return *value
}

func firstNonEmpty(value, fallback string) string {
	if value != "" {
		return value
	}
	return fallback
}
