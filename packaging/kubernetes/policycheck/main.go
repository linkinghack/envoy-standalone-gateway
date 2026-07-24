package main

import (
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"sort"
	"strings"

	yamlv3 "gopkg.in/yaml.v3"
)

type object map[string]any

type manifest struct {
	objects []object
}

func main() {
	defaultPath := flag.String("default", "", "default chart render")
	scopedPath := flag.String("scoped", "", "namespace-scoped discovery render")
	offPath := flag.String("off", "", "discovery-disabled render")
	featuresPath := flag.String("features", "", "optional resources render")
	flag.Parse()
	for name, path := range map[string]string{
		"default": *defaultPath, "scoped": *scopedPath, "off": *offPath, "features": *featuresPath,
	} {
		if path == "" {
			fatalf("-%s is required", name)
		}
	}
	defaultManifest := mustLoad(*defaultPath)
	scopedManifest := mustLoad(*scopedPath)
	offManifest := mustLoad(*offPath)
	featuresManifest := mustLoad(*featuresPath)
	if err := validateDefault(defaultManifest); err != nil {
		fatalf("default render: %v", err)
	}
	if err := validateScoped(scopedManifest); err != nil {
		fatalf("scoped render: %v", err)
	}
	if err := validateOff(offManifest); err != nil {
		fatalf("off render: %v", err)
	}
	if err := validateFeatures(featuresManifest); err != nil {
		fatalf("features render: %v", err)
	}
	fmt.Println("Helm policy: native resources, minimal RBAC and security defaults verified")
}

func mustLoad(path string) manifest {
	file, err := os.Open(path)
	if err != nil {
		fatalf("open %s: %v", path, err)
	}
	defer func() { _ = file.Close() }()
	decoder := yamlv3.NewDecoder(file)
	var result manifest
	for {
		var value object
		err := decoder.Decode(&value)
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			fatalf("decode %s: %v", path, err)
		}
		if len(value) != 0 {
			result.objects = append(result.objects, value)
		}
	}
	return result
}

func validateDefault(values manifest) error {
	allowedKinds := map[string]bool{
		"ServiceAccount": true, "ConfigMap": true, "ClusterRole": true, "ClusterRoleBinding": true,
		"Service": true, "Deployment": true,
	}
	for _, value := range values.objects {
		kind := stringValue(value, "kind")
		if !allowedKinds[kind] {
			return fmt.Errorf("unexpected or non-native kind %q", kind)
		}
	}
	if err := validateRBAC(values); err != nil {
		return err
	}
	deployment, err := one(values, "Deployment")
	if err != nil {
		return err
	}
	podSpec := mapValue(mapValue(mapValue(deployment, "spec"), "template"), "spec")
	if boolValue(podSpec, "hostNetwork") || boolValue(podSpec, "hostPID") || boolValue(podSpec, "hostIPC") {
		return errors.New("host namespace sharing is forbidden")
	}
	podSecurity := mapValue(podSpec, "securityContext")
	if !boolValue(podSecurity, "runAsNonRoot") || stringValue(mapValue(podSecurity, "seccompProfile"), "type") != "RuntimeDefault" {
		return errors.New("pod must enforce non-root and RuntimeDefault seccomp")
	}
	containers := sliceValue(podSpec, "containers")
	initContainers := sliceValue(podSpec, "initContainers")
	if names(containers) != "envoy,esgw" || names(initContainers) != "initialize-config" {
		return fmt.Errorf("unexpected containers=%s initContainers=%s", names(containers), names(initContainers))
	}
	for _, container := range append(append([]any(nil), containers...), initContainers...) {
		containerMap := asMap(container)
		security := mapValue(containerMap, "securityContext")
		if boolValue(security, "allowPrivilegeEscalation") || !boolValue(security, "readOnlyRootFilesystem") {
			return fmt.Errorf("container %s lacks hardened security context", stringValue(containerMap, "name"))
		}
		if !containsString(sliceValue(mapValue(security, "capabilities"), "drop"), "ALL") {
			return fmt.Errorf("container %s does not drop all capabilities", stringValue(containerMap, "name"))
		}
		resources := mapValue(containerMap, "resources")
		if len(mapValue(resources, "requests")) == 0 || len(mapValue(resources, "limits")) == 0 {
			return fmt.Errorf("container %s lacks requests/limits", stringValue(containerMap, "name"))
		}
	}
	for _, container := range containers {
		containerMap := asMap(container)
		for _, probe := range []string{"startupProbe", "readinessProbe", "livenessProbe"} {
			if len(mapValue(containerMap, probe)) == 0 {
				return fmt.Errorf("container %s lacks %s", stringValue(containerMap, "name"), probe)
			}
		}
	}
	for _, volume := range sliceValue(podSpec, "volumes") {
		if len(mapValue(asMap(volume), "hostPath")) != 0 {
			return errors.New("hostPath volume is forbidden")
		}
	}
	config, err := one(values, "ConfigMap")
	if err != nil {
		return err
	}
	envoyConfig := stringValue(mapValue(config, "data"), "envoy.yaml")
	if !strings.Contains(envoyConfig, "address: 127.0.0.1") || !strings.Contains(envoyConfig, "port_value: 9901") {
		return errors.New("Envoy admin is not pinned to Pod loopback")
	}
	services := byKind(values, "Service")
	if len(services) != 2 {
		return fmt.Errorf("service count=%d, want separate management/gateway services", len(services))
	}
	return nil
}

func validateScoped(values manifest) error {
	if len(byKind(values, "ClusterRole")) != 0 || len(byKind(values, "ClusterRoleBinding")) != 0 {
		return errors.New("namespace-scoped discovery rendered cluster RBAC")
	}
	roles, bindings := byKind(values, "Role"), byKind(values, "RoleBinding")
	if len(roles) != 2 || len(bindings) != 2 {
		return fmt.Errorf("roles=%d bindings=%d, want two each", len(roles), len(bindings))
	}
	want := []string{"team-a", "team-b"}
	if !equalStrings(namespaces(roles), want) || !equalStrings(namespaces(bindings), want) {
		return fmt.Errorf("namespace-scoped RBAC namespaces roles=%v bindings=%v", namespaces(roles), namespaces(bindings))
	}
	return validateRBAC(values)
}

func validateOff(values manifest) error {
	for _, kind := range []string{"Role", "RoleBinding", "ClusterRole", "ClusterRoleBinding"} {
		if len(byKind(values, kind)) != 0 {
			return fmt.Errorf("discovery off rendered %s", kind)
		}
	}
	serviceAccount, err := one(values, "ServiceAccount")
	if err != nil {
		return err
	}
	if boolValue(serviceAccount, "automountServiceAccountToken") {
		return errors.New("discovery off still automounts ServiceAccount token")
	}
	deployment, err := one(values, "Deployment")
	if err != nil {
		return err
	}
	podSpec := mapValue(mapValue(mapValue(deployment, "spec"), "template"), "spec")
	if boolValue(podSpec, "automountServiceAccountToken") {
		return errors.New("discovery off Pod still automounts ServiceAccount token")
	}
	return nil
}

func validateFeatures(values manifest) error {
	for _, kind := range []string{"Secret", "PersistentVolumeClaim", "PodDisruptionBudget", "NetworkPolicy"} {
		if len(byKind(values, kind)) != 1 {
			return fmt.Errorf("optional %s was not rendered exactly once", kind)
		}
	}
	networkPolicy, _ := one(values, "NetworkPolicy")
	spec := mapValue(networkPolicy, "spec")
	if !containsString(sliceValue(spec, "policyTypes"), "Ingress") || containsString(sliceValue(spec, "policyTypes"), "Egress") {
		return errors.New("NetworkPolicy must isolate ingress without silently constraining workload egress")
	}
	if len(sliceValue(spec, "ingress")) != 2 {
		return errors.New("NetworkPolicy must independently allow management and gateway ingress")
	}
	deployment, _ := one(values, "Deployment")
	strategy := mapValue(mapValue(deployment, "spec"), "strategy")
	if stringValue(strategy, "type") != "Recreate" || len(mapValue(strategy, "rollingUpdate")) != 0 {
		return errors.New("persistent single-writer deployment must use Recreate strategy")
	}
	return nil
}

func validateRBAC(values manifest) error {
	for _, kind := range []string{"Role", "ClusterRole"} {
		for _, role := range byKind(values, kind) {
			for _, ruleValue := range sliceValue(role, "rules") {
				rule := asMap(ruleValue)
				verbs := stringSlice(sliceValue(rule, "verbs"))
				if !equalStrings(verbs, []string{"get", "list", "watch"}) {
					return fmt.Errorf("%s has verbs %v", kind, verbs)
				}
				resources := stringSlice(sliceValue(rule, "resources"))
				if len(resources) != 1 || (resources[0] != "services" && resources[0] != "endpointslices") {
					return fmt.Errorf("%s has forbidden resources %v", kind, resources)
				}
			}
		}
	}
	return nil
}

func one(values manifest, kind string) (object, error) {
	items := byKind(values, kind)
	if len(items) != 1 {
		return nil, fmt.Errorf("%s count=%d, want 1", kind, len(items))
	}
	return items[0], nil
}

func byKind(values manifest, kind string) []object {
	var result []object
	for _, value := range values.objects {
		if stringValue(value, "kind") == kind {
			result = append(result, value)
		}
	}
	return result
}

func namespaces(values []object) []string {
	result := make([]string, 0, len(values))
	for _, value := range values {
		result = append(result, stringValue(mapValue(value, "metadata"), "namespace"))
	}
	sort.Strings(result)
	return result
}

func names(values []any) string {
	result := make([]string, 0, len(values))
	for _, value := range values {
		result = append(result, stringValue(asMap(value), "name"))
	}
	sort.Strings(result)
	return strings.Join(result, ",")
}

func mapValue(value object, key string) object {
	return asMap(value[key])
}

func sliceValue(value object, key string) []any {
	switch result := value[key].(type) {
	case []any:
		return result
	case []string:
		values := make([]any, len(result))
		for index := range result {
			values[index] = result[index]
		}
		return values
	default:
		return nil
	}
}

func stringValue(value object, key string) string {
	result, _ := value[key].(string)
	return result
}

func boolValue(value object, key string) bool {
	result, _ := value[key].(bool)
	return result
}

func asMap(value any) object {
	switch result := value.(type) {
	case object:
		return result
	case map[string]any:
		return result
	default:
		return nil
	}
}

func stringSlice(values []any) []string {
	result := make([]string, 0, len(values))
	for _, value := range values {
		if text, ok := value.(string); ok {
			result = append(result, text)
		}
	}
	sort.Strings(result)
	return result
}

func containsString(values []any, want string) bool {
	for _, value := range values {
		if value == want {
			return true
		}
	}
	return false
}

func equalStrings(left, right []string) bool {
	if len(left) != len(right) {
		return false
	}
	for index := range left {
		if left[index] != right[index] {
			return false
		}
	}
	return true
}

func fatalf(format string, values ...any) {
	fmt.Fprintf(os.Stderr, "error: "+format+"\n", values...)
	os.Exit(1)
}
