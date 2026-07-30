package state

import (
	"encoding/json"
	"strings"
	"testing"

	adminv3 "github.com/envoyproxy/go-control-plane/envoy/admin/v3"
	bootstrapv3 "github.com/envoyproxy/go-control-plane/envoy/config/bootstrap/v3"
	corev3 "github.com/envoyproxy/go-control-plane/envoy/config/core/v3"
	listenerv3 "github.com/envoyproxy/go-control-plane/envoy/config/listener/v3"
	routev3 "github.com/envoyproxy/go-control-plane/envoy/config/route/v3"
	hcmv3 "github.com/envoyproxy/go-control-plane/envoy/extensions/filters/network/http_connection_manager/v3"
	tcpproxyv3 "github.com/envoyproxy/go-control-plane/envoy/extensions/filters/network/tcp_proxy/v3"
	udpproxyv3 "github.com/envoyproxy/go-control-plane/envoy/extensions/filters/udp/udp_proxy/v3"
	matcherv3 "github.com/envoyproxy/go-control-plane/envoy/type/matcher/v3"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/types/known/anypb"
	"google.golang.org/protobuf/types/known/wrapperspb"
)

func TestParseTrafficTopologyFromObservedEnvoySnapshot(t *testing.T) {
	t.Parallel()
	dump := observedTopologyDump(t)
	clusters := []byte(`{
		"cluster_statuses": [
			{"name":"us/catalog","host_statuses":[
				{"address":{"socket_address":{"address":"10.0.0.2","port_value":8080}},"health_status":"HEALTHY","weight":1}
			]},
			{"name":"us/catalog-canary","host_statuses":[
				{"address":{"socket_address":{"address":"10.0.0.3","port_value":8080}},"health_status":"UNHEALTHY","weight":2}
			]},
			{"name":"native/unused","host_statuses":[]}
		]
	}`)

	topology := parseTrafficTopology(dump, clusters)
	if len(topology.Nodes) != 12 {
		t.Fatalf("nodes=%d, want 12: %#v", len(topology.Nodes), topology.Nodes)
	}
	if len(topology.Edges) != 10 {
		t.Fatalf("edges=%d, want 10: %#v", len(topology.Edges), topology.Edges)
	}
	if len(topology.Warnings) != 0 {
		t.Fatalf("warnings=%#v", topology.Warnings)
	}

	nodeIDs := map[string]bool{}
	for _, node := range topology.Nodes {
		if nodeIDs[node.ID] {
			t.Fatalf("duplicate node id %q", node.ID)
		}
		nodeIDs[node.ID] = true
	}
	for _, edge := range topology.Edges {
		if !nodeIDs[edge.Source] || !nodeIDs[edge.Target] {
			t.Fatalf("dangling edge %#v", edge)
		}
	}

	var routeEdges []TopologyEdge
	var catalogNode, nativeNode *TopologyNode
	for i := range topology.Nodes {
		node := &topology.Nodes[i]
		switch node.Name {
		case "us/catalog":
			catalogNode = node
		case "native/unused":
			nativeNode = node
		}
	}
	for _, edge := range topology.Edges {
		if edge.Kind == "route" {
			routeEdges = append(routeEdges, edge)
		}
	}
	if len(routeEdges) != 3 {
		t.Fatalf("route edges=%d, want 3", len(routeEdges))
	}
	first := routeEdges[0].Match
	if first == nil || first.Priority != 0 || first.PathType != "prefix" || first.Path != "/api" ||
		len(first.Methods) != 2 || first.Methods[0] != "GET" || !strings.Contains(first.Summary, "GET|POST") ||
		!strings.Contains(first.AriaLabel, "x-tenant=shop") {
		t.Fatalf("first match=%#v", first)
	}
	if catalogNode == nil || catalogNode.Owner == nil || catalogNode.Owner.Kind != "Upstream" ||
		catalogNode.Health != "HEALTHY" || len(catalogNode.Endpoints) != 1 {
		t.Fatalf("catalog node=%#v", catalogNode)
	}
	if nativeNode == nil || nativeNode.Owner != nil {
		t.Fatalf("native cluster should be visible and unowned: %#v", nativeNode)
	}
}

func TestParseTrafficTopologyKeepsValidResourcesWhenOneDumpEntryIsUnknown(t *testing.T) {
	t.Parallel()
	valid := observedTopologyDump(t)
	var envelope struct {
		Configs []json.RawMessage `json:"configs"`
	}
	if err := json.Unmarshal(valid, &envelope); err != nil {
		t.Fatal(err)
	}
	envelope.Configs = append(envelope.Configs, json.RawMessage(`{"@type":"type.googleapis.com/example.Unknown","value":"ignored"}`))
	body, err := json.Marshal(envelope)
	if err != nil {
		t.Fatal(err)
	}

	topology := parseTrafficTopology(body, []byte(`{"cluster_statuses":[]}`))
	if len(topology.Nodes) == 0 || len(topology.Edges) == 0 {
		t.Fatalf("valid topology was discarded: %#v", topology)
	}
	if len(topology.Warnings) != 1 || !strings.Contains(topology.Warnings[0].Message, "unsupported config dump type") {
		t.Fatalf("warnings=%#v", topology.Warnings)
	}
}

func TestParseTrafficTopologyAcceptsStructuredEnvoyHealthStatus(t *testing.T) {
	t.Parallel()
	clusters := []byte(`{
		"cluster_statuses": [{
			"name":"us/catalog",
			"host_statuses":[{
				"address":{"socket_address":{"address":"10.0.0.2","port_value":8080}},
				"health_status":{
					"eds_health_status":"HEALTHY",
					"failed_active_health_check":true
				},
				"weight":2
			}]
		}]
	}`)

	topology := parseTrafficTopology([]byte(`{"configs":[]}`), clusters)
	if len(topology.Nodes) != 2 || len(topology.Edges) != 1 {
		t.Fatalf("topology=%#v", topology)
	}
	var endpoint *TopologyNode
	for i := range topology.Nodes {
		if topology.Nodes[i].Kind == "endpoint" {
			endpoint = &topology.Nodes[i]
		}
	}
	if endpoint == nil || endpoint.Health != "HEALTHY" {
		t.Fatalf("endpoint=%#v", endpoint)
	}
	var cluster *TopologyNode
	for i := range topology.Nodes {
		if topology.Nodes[i].Kind == "cluster" {
			cluster = &topology.Nodes[i]
		}
	}
	if cluster == nil || len(cluster.Endpoints) != 1 ||
		len(cluster.Endpoints[0].FailFlags) != 1 ||
		cluster.Endpoints[0].FailFlags[0] != "failed_active_health_check" {
		t.Fatalf("cluster=%#v", cluster)
	}
}

func TestParseTrafficTopologyDeduplicatesStaticListenerBootstrapEvidence(t *testing.T) {
	t.Parallel()
	var dump adminv3.ConfigDump
	if err := protojson.Unmarshal(observedTopologyDump(t), &dump); err != nil {
		t.Fatal(err)
	}
	var listeners adminv3.ListenersConfigDump
	if err := dump.Configs[0].UnmarshalTo(&listeners); err != nil {
		t.Fatal(err)
	}
	var listener listenerv3.Listener
	if err := listeners.DynamicListeners[0].ActiveState.Listener.UnmarshalTo(&listener); err != nil {
		t.Fatal(err)
	}
	bootstrapDump, err := anypb.New(&adminv3.BootstrapConfigDump{
		Bootstrap: &bootstrapv3.Bootstrap{
			StaticResources: &bootstrapv3.Bootstrap_StaticResources{
				Listeners: []*listenerv3.Listener{&listener},
			},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	dump.Configs = append(dump.Configs, bootstrapDump)
	body, err := protojson.Marshal(&dump)
	if err != nil {
		t.Fatal(err)
	}

	topology := parseTrafficTopology(body, []byte(`{"cluster_statuses":[]}`))
	routeNodes := 0
	virtualHostNodes := 0
	for _, node := range topology.Nodes {
		switch node.Kind {
		case "route":
			routeNodes++
		case "virtual_host":
			virtualHostNodes++
		}
	}
	if routeNodes != 3 || virtualHostNodes != 1 {
		t.Fatalf("route nodes=%d, virtual hosts=%d: %#v", routeNodes, virtualHostNodes, topology.Nodes)
	}
}

func TestParseTrafficTopologyKeepsListenerWhenNestedFilterAnyIsUnknown(t *testing.T) {
	t.Parallel()
	var document any
	if err := json.Unmarshal(observedTopologyDump(t), &document); err != nil {
		t.Fatal(err)
	}
	if !appendUnknownNetworkFilter(document) {
		t.Fatal("listener filters not found in fixture")
	}
	body, err := json.Marshal(document)
	if err != nil {
		t.Fatal(err)
	}

	topology := parseTrafficTopology(body, []byte(`{"cluster_statuses":[]}`))
	if len(topology.Nodes) == 0 || len(topology.Edges) == 0 {
		t.Fatalf("nested unknown Any discarded valid listener: %#v", topology)
	}
	var found bool
	for _, warning := range topology.Warnings {
		if strings.Contains(warning.Message, "unsupported Any type type.googleapis.com/example.UnknownFilter") {
			found = true
		}
	}
	if !found {
		t.Fatalf("warnings=%#v", topology.Warnings)
	}
}

func TestParseTrafficTopologyMaterializesTCPAndUDPForwarding(t *testing.T) {
	t.Parallel()
	tcpConfig, err := anypb.New(&tcpproxyv3.TcpProxy{
		StatPrefix: "rt/tls-pass/forward",
		ClusterSpecifier: &tcpproxyv3.TcpProxy_Cluster{
			Cluster: "us/tls-backend",
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	udpConfig, err := anypb.New(&udpproxyv3.UdpProxyConfig{
		StatPrefix: "rt/dns/forward",
		RouteSpecifier: &udpproxyv3.UdpProxyConfig_Cluster{
			Cluster: "us/dns-backend",
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	listeners := []*listenerv3.Listener{
		{
			Name: "lis/tls",
			FilterChains: []*listenerv3.FilterChain{{
				FilterChainMatch: &listenerv3.FilterChainMatch{ServerNames: []string{"db.example.test"}},
				Filters: []*listenerv3.Filter{{
					Name: "envoy.filters.network.tcp_proxy",
					ConfigType: &listenerv3.Filter_TypedConfig{
						TypedConfig: tcpConfig,
					},
				}},
			}},
		},
		{
			Name: "lis/dns",
			ListenerFilters: []*listenerv3.ListenerFilter{{
				Name: "envoy.filters.udp_listener.udp_proxy",
				ConfigType: &listenerv3.ListenerFilter_TypedConfig{
					TypedConfig: udpConfig,
				},
			}},
		},
	}
	listenerDump := &adminv3.ListenersConfigDump{}
	for _, listener := range listeners {
		resource, marshalErr := anypb.New(listener)
		if marshalErr != nil {
			t.Fatal(marshalErr)
		}
		listenerDump.DynamicListeners = append(listenerDump.DynamicListeners, &adminv3.ListenersConfigDump_DynamicListener{
			Name: listener.GetName(),
			ActiveState: &adminv3.ListenersConfigDump_DynamicListenerState{
				Listener: resource,
			},
		})
	}
	wrapped, err := anypb.New(listenerDump)
	if err != nil {
		t.Fatal(err)
	}
	body, err := protojson.Marshal(&adminv3.ConfigDump{Configs: []*anypb.Any{wrapped}})
	if err != nil {
		t.Fatal(err)
	}

	topology := parseTrafficTopology(body, []byte(`{"cluster_statuses":[]}`))
	owners := map[string]bool{}
	foundSNI := false
	for _, node := range topology.Nodes {
		if node.Kind == "route" && node.Owner != nil {
			owners[node.Owner.Name] = true
		}
	}
	for _, edge := range topology.Edges {
		if edge.Match != nil && len(edge.Match.SNI) == 1 && edge.Match.SNI[0] == "db.example.test" {
			foundSNI = true
		}
	}
	if !owners["tls-pass"] || !owners["dns"] || !foundSNI {
		t.Fatalf("owners=%v foundSNI=%t topology=%#v", owners, foundSNI, topology)
	}
}

func TestParseTrafficTopologyKeepsInlineRouteInstancesPerStaticListener(t *testing.T) {
	t.Parallel()
	inline := &routev3.RouteConfiguration{
		Name: "inline/shared",
		VirtualHosts: []*routev3.VirtualHost{{
			Name: "vh/shared", Domains: []string{"*"},
			Routes: []*routev3.Route{{
				StatPrefix: "rt/shared/main",
				Match:      &routev3.RouteMatch{PathSpecifier: &routev3.RouteMatch_Prefix{Prefix: "/"}},
				Action: &routev3.Route_Route{Route: &routev3.RouteAction{
					ClusterSpecifier: &routev3.RouteAction_Cluster{Cluster: "us/shared"},
				}},
			}},
		}},
	}
	dump := &adminv3.ListenersConfigDump{}
	for _, name := range []string{"lis/one", "lis/two"} {
		hcmConfig, err := anypb.New(&hcmv3.HttpConnectionManager{
			StatPrefix: name,
			RouteSpecifier: &hcmv3.HttpConnectionManager_RouteConfig{
				RouteConfig: inline,
			},
		})
		if err != nil {
			t.Fatal(err)
		}
		resource, err := anypb.New(&listenerv3.Listener{
			Name: name,
			FilterChains: []*listenerv3.FilterChain{{Filters: []*listenerv3.Filter{{
				Name: "envoy.filters.network.http_connection_manager",
				ConfigType: &listenerv3.Filter_TypedConfig{
					TypedConfig: hcmConfig,
				},
			}}}},
		})
		if err != nil {
			t.Fatal(err)
		}
		dump.StaticListeners = append(dump.StaticListeners, &adminv3.ListenersConfigDump_StaticListener{Listener: resource})
	}
	wrapped, err := anypb.New(dump)
	if err != nil {
		t.Fatal(err)
	}
	body, err := protojson.Marshal(&adminv3.ConfigDump{Configs: []*anypb.Any{wrapped}})
	if err != nil {
		t.Fatal(err)
	}

	topology := parseTrafficTopology(body, []byte(`{"cluster_statuses":[]}`))
	routeIDs := map[string]bool{}
	for _, node := range topology.Nodes {
		if node.Kind == "route" && node.Owner != nil && node.Owner.Name == "shared" {
			routeIDs[node.ID] = true
		}
	}
	if len(routeIDs) != 2 {
		t.Fatalf("materialized shared route instances=%d, want 2: %#v", len(routeIDs), topology.Nodes)
	}
}

func appendUnknownNetworkFilter(value any) bool {
	switch item := value.(type) {
	case map[string]any:
		if filters, ok := item["filters"].([]any); ok {
			item["filters"] = append(filters, map[string]any{
				"name": "example.filters.network.unknown",
				"typedConfig": map[string]any{
					"@type": "type.googleapis.com/example.UnknownFilter",
					"value": "ignored",
				},
			})
			return true
		}
		for _, child := range item {
			if appendUnknownNetworkFilter(child) {
				return true
			}
		}
	case []any:
		for _, child := range item {
			if appendUnknownNetworkFilter(child) {
				return true
			}
		}
	}
	return false
}

func observedTopologyDump(t *testing.T) []byte {
	t.Helper()
	hcmConfig, err := anypb.New(&hcmv3.HttpConnectionManager{
		StatPrefix: "lis/public",
		RouteSpecifier: &hcmv3.HttpConnectionManager_Rds{Rds: &hcmv3.Rds{
			RouteConfigName: "rc/public",
			ConfigSource: &corev3.ConfigSource{
				ResourceApiVersion: corev3.ApiVersion_V3,
				ConfigSourceSpecifier: &corev3.ConfigSource_Ads{
					Ads: &corev3.AggregatedConfigSource{},
				},
			},
		}},
	})
	if err != nil {
		t.Fatal(err)
	}
	listener := &listenerv3.Listener{
		Name: "lis/public",
		Address: &corev3.Address{Address: &corev3.Address_SocketAddress{SocketAddress: &corev3.SocketAddress{
			Address: "0.0.0.0", PortSpecifier: &corev3.SocketAddress_PortValue{PortValue: 8080},
		}}},
		FilterChains: []*listenerv3.FilterChain{{Filters: []*listenerv3.Filter{{
			Name: "envoy.filters.network.http_connection_manager",
			ConfigType: &listenerv3.Filter_TypedConfig{
				TypedConfig: hcmConfig,
			},
		}}}},
	}
	listenerAny, err := anypb.New(listener)
	if err != nil {
		t.Fatal(err)
	}
	listenerDump, err := anypb.New(&adminv3.ListenersConfigDump{
		DynamicListeners: []*adminv3.ListenersConfigDump_DynamicListener{{
			Name: "lis/public",
			ActiveState: &adminv3.ListenersConfigDump_DynamicListenerState{
				VersionInfo: "42", Listener: listenerAny,
			},
		}},
	})
	if err != nil {
		t.Fatal(err)
	}

	methodMatcher := &routev3.HeaderMatcher{
		Name: ":method",
		HeaderMatchSpecifier: &routev3.HeaderMatcher_StringMatch{StringMatch: &matcherv3.StringMatcher{
			MatchPattern: &matcherv3.StringMatcher_SafeRegex{
				SafeRegex: &matcherv3.RegexMatcher{Regex: "^(?:GET|POST)$"},
			},
		}},
	}
	routeConfig := &routev3.RouteConfiguration{
		Name: "rc/public",
		VirtualHosts: []*routev3.VirtualHost{{
			Name: "vh/catalog", Domains: []string{"api.example.test"},
			Routes: []*routev3.Route{
				{
					StatPrefix: "rt/catalog/main",
					Match: &routev3.RouteMatch{
						PathSpecifier: &routev3.RouteMatch_Prefix{Prefix: "/api"},
						Headers: []*routev3.HeaderMatcher{
							methodMatcher,
							{
								Name: "x-tenant",
								HeaderMatchSpecifier: &routev3.HeaderMatcher_StringMatch{StringMatch: &matcherv3.StringMatcher{
									MatchPattern: &matcherv3.StringMatcher_Exact{Exact: "shop"},
								}},
							},
						},
						QueryParameters: []*routev3.QueryParameterMatcher{{
							Name: "debug",
							QueryParameterMatchSpecifier: &routev3.QueryParameterMatcher_PresentMatch{
								PresentMatch: true,
							},
						}},
					},
					Action: &routev3.Route_Route{Route: &routev3.RouteAction{
						ClusterSpecifier: &routev3.RouteAction_WeightedClusters{WeightedClusters: &routev3.WeightedCluster{
							Clusters: []*routev3.WeightedCluster_ClusterWeight{
								{Name: "us/catalog", Weight: wrapperspb.UInt32(90)},
								{Name: "us/catalog-canary", Weight: wrapperspb.UInt32(10)},
							},
						}},
					}},
				},
				{
					StatPrefix: "rt/catalog/redirect",
					Match:      &routev3.RouteMatch{PathSpecifier: &routev3.RouteMatch_Path{Path: "/old"}},
					Action: &routev3.Route_Redirect{Redirect: &routev3.RedirectAction{
						ResponseCode: routev3.RedirectAction_MOVED_PERMANENTLY,
						HostRedirect: "example.test",
					}},
				},
				{
					StatPrefix: "rt/catalog/health",
					Match:      &routev3.RouteMatch{PathSpecifier: &routev3.RouteMatch_Path{Path: "/health"}},
					Action: &routev3.Route_DirectResponse{DirectResponse: &routev3.DirectResponseAction{
						Status: 204,
					}},
				},
			},
		}},
	}
	routeAny, err := anypb.New(routeConfig)
	if err != nil {
		t.Fatal(err)
	}
	routeDump, err := anypb.New(&adminv3.RoutesConfigDump{
		DynamicRouteConfigs: []*adminv3.RoutesConfigDump_DynamicRouteConfig{{
			VersionInfo: "42", RouteConfig: routeAny,
		}},
	})
	if err != nil {
		t.Fatal(err)
	}
	body, err := protojson.Marshal(&adminv3.ConfigDump{Configs: []*anypb.Any{listenerDump, routeDump}})
	if err != nil {
		t.Fatal(err)
	}
	return body
}
