# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

The primary users are traditional operations engineers and SREs who operate Linux servers or small self-hosted environments and currently use Nginx or HAProxy. They need to deploy and maintain a capable reverse proxy or API gateway without first learning Envoy's expert-level configuration model.

Secondary users include backend developers who need a fast, declarative gateway for their services; Envoy experts and platform engineers who need native Envoy control; and technical leads at small or mid-sized teams who need a professional self-hosted gateway console without commercial licensing costs.

## Product Purpose

Envoy Standalone Gateway is a lightweight management plane and web console for running Envoy as a general-purpose standalone API gateway and reverse proxy. It lets operators describe gateway behavior with an approachable, platform-neutral configuration model or use native Envoy static configuration, validates and compiles that configuration, and delivers it to Envoy through generated static YAML or a live xDS control plane.

Success means an operator can install the gateway on Linux, in Docker, or optionally in Kubernetes; configure a first reverse proxy in ten minutes or less; safely publish changes; and inspect the actual runtime state and traffic health of Envoy from the console. The data plane must continue serving its last valid configuration if the management plane becomes unavailable.

## Positioning

The product makes Envoy a first-class Nginx replacement without requiring Kubernetes. Its distinct mechanism is a human-oriented gateway configuration protocol that compiles to official Envoy resources, with a native Envoy escape hatch for experts, two interchangeable delivery modes (static and xDS), and an open-source professional administration console.

## Operating Context

The product is self-hosted and used to manage one or more Envoy instances in bare-metal or virtual Linux hosts, Docker/OCI containers, and optionally Kubernetes. Operators work through the web console, authenticated REST APIs, configuration files, and packaging supplied for systemd, Docker Compose, and Helm/Kubernetes deployments. Kubernetes service discovery is an optional environmental enhancement; it is not the configuration authority or a runtime dependency outside Kubernetes.

Common workflows include configuring TLS termination and routing to upstream services, publishing and rolling back validated configuration versions, viewing compiled Envoy output, checking listeners/clusters/routes/endpoints and certificate state, inspecting traffic statistics, and diagnosing whether a change became effective.

## Capabilities and Constraints

- The user-facing gateway protocol uses a small set of platform-neutral concepts, including Gateway, Listener, Route, Upstream, Policy, and versioned `apiVersion` documents.
- The protocol covers HTTP reverse-proxy and API-gateway needs such as host/path/header matching, rewrites, TLS termination and SNI certificates, load balancing, health checks, timeouts/retries, and (as delivered by the current project) policy, L4, and Envoy-resource extensions.
- Users may submit native Envoy static configuration; both authoring modes compile to the same internal Envoy resource model.
- Delivery supports generated static YAML and an ADS/xDS control plane. Configuration is validated atomically before delivery, and the project supports managed or externally run Envoy instances.
- The console exposes configuration editing and publication, immutable versions and rollback, runtime state, traffic statistics, certificates, expert/native configuration, Kubernetes discovery when available, and system/health information.
- Supported first-class deployment targets are Linux/systemd and Docker/OCI; Kubernetes is supported but optional. The management plane is a single lightweight binary with no mandatory external service dependency.
- Envoy remains the unmodified official data plane; the management plane is not on the request data path.
- The project is AGPL-3.0 licensed.
- Product naming is not finalized. `Envoy Standalone Gateway` is the current working product name. The console label “Signal Desk” was an unconfirmed implementation placeholder and is not a brand commitment; future work must not treat it as the product name.

## Brand Commitments

The confirmed commitment is the working name `Envoy Standalone Gateway` until the owner selects a final name. The product is open source, self-hosted, professional, and operator-oriented. No final console brand, logo, color system, or typography has been approved; visual work must not infer a permanent brand from the placeholder “Signal Desk” label.

## Evidence on Hand

- Product overview, goals, personas, scenarios, requirements, and non-goals: `README.md` and `design_docs/requirements/01-initial-requirements-analysis.md`.
- Architecture and configuration/delivery/state/API design: `design_docs/system_design/`.
- Current milestone and implementation status: `README.md` (M1 available) and `design_docs/dev_manage/sprints/README.md`.
- Operator documentation: `docs/quickstart.md`, `docs/configuration.md`, `docs/operations.md`, `docs/security.md`, `docs/kubernetes.md`, `docs/upgrade.md`, and `docs/release.md`.
- Current web console implementation and routes: `web/src/`, including `web/src/app.tsx` and `web/src/components/app-shell.tsx`.
- There are no confirmed customer testimonials, benchmark claims, paid-tier claims, or finalized brand assets. Future work must not fabricate them.

## Product Principles

1. Make Envoy approachable without hiding its power.
2. Keep Kubernetes optional; the standalone deployment is complete on its own.
3. Validate and publish atomically, with the last valid data-plane state preserved.
4. Show operators the real effective Envoy state, not only the intended configuration.
5. Keep the management plane lightweight, self-hostable, and faithful to the official Envoy data plane.

## Accessibility & Inclusion

The web console must support keyboard operation, visible focus, readable contrast, responsive layouts for desktop and mobile screens, and reduced-motion preferences. No product-specific accessibility standard beyond these web-console requirements has been confirmed.
