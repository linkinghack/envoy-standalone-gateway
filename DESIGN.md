---
name: Envoy Standalone Gateway Console
description: A high-clarity operations console for configuring, publishing, and observing Envoy.
colors:
  ink: "#0b1220"
  canvas: "#f4f7fb"
  surface: "#ffffff"
  line: "#d7dee9"
  primary: "#2563eb"
  primary-strong: "#1d4ed8"
  healthy: "#0f9f8c"
  warning: "#d97706"
  danger: "#dc2626"
  muted: "#526174"
typography:
  display:
    fontFamily: "IBM Plex Sans Variable"
    fontSize: "2.25rem"
    fontWeight: 650
    lineHeight: 1.08
  headline:
    fontFamily: "IBM Plex Sans Variable"
    fontSize: "1.35rem"
    fontWeight: 650
    lineHeight: 1.2
  body:
    fontFamily: "IBM Plex Sans Variable"
    fontSize: "0.9375rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "IBM Plex Mono"
    fontSize: "0.6875rem"
    fontWeight: 500
    lineHeight: 1.3
rounded:
  sm: "6px"
  md: "8px"
  lg: "10px"
spacing:
  page: "32px"
  section: "24px"
  control: "12px"

# Design System: Envoy Standalone Gateway Console

## Overview

**Creative North Star: “The Control Room Instrument Panel.”**

This console is built for an operator who is watching a live gateway during a change window. The interface should feel like a dependable instrument panel: calm, explicit, high-contrast, and organized around current state and the next safe action. It is not a marketing surface and it does not use editorial or decorative typography to create drama.

The visual world uses a light work surface for long reading sessions, a deep graphite navigation rail for orientation, and cobalt as the deliberate action color. Green, amber, and red are reserved for operational state. Information is carried by hierarchy, whitespace, tables, and small status markers rather than ornamental effects.

**Key Characteristics:**
- High-contrast light workspace with a persistent dark navigation rail.
- IBM Plex Sans for interface text and IBM Plex Mono only for identifiers, versions, and code.
- Compact, rectangular controls with 6–10px corners; no pills for primary navigation.
- Clear hierarchy: route configuration first, publication second, health and traffic immediately visible.

## Colors

The palette is a restrained operational system: neutral surfaces establish calm, cobalt marks action, and semantic colors carry state.

### Primary
- **Cobalt action** (#2563EB): Primary actions, active navigation, links, and focused controls.
- **Cobalt strong** (#1D4ED8): Hover and pressed action states.

### Secondary
- **Healthy teal** (#0F9F8C): Confirmed healthy state and successful validation.
- **Warning amber** (#D97706): Stale state, pending confirmation, and attention-required conditions.
- **Danger red** (#DC2626): Blocking errors and destructive actions.

### Neutral
- **Graphite** (#0B1220): Navigation rail, code surfaces, and high-emphasis text.
- **Canvas** (#F4F7FB): Application background.
- **Surface** (#FFFFFF): Panels, fields, and working areas.
- **Divider** (#D7DEE9): Structural borders and table rules.
- **Muted slate** (#526174): Secondary text and supporting metadata.

### Named Rules
**The Signal Discipline Rule.** Semantic colors describe state; they never decorate a surface. One screen may use many neutral surfaces, but only the state that needs attention earns color.

## Typography

**Display Font:** IBM Plex Sans Variable
**Body Font:** IBM Plex Sans Variable
**Label/Mono Font:** IBM Plex Mono

**Character:** IBM Plex Sans is legible at small sizes and remains authoritative in headings. IBM Plex Mono is reserved for values that benefit from alignment or exact transcription: route paths, object names, versions, timestamps, and code.

### Hierarchy
- **Display** (650, 36px, 1.08): Page titles and the primary operational question.
- **Headline** (650, 22px, 1.2): Panel and section titles.
- **Title** (600, 16px, 1.3): Resource names and row labels.
- **Body** (400, 15px, 1.5): Explanations and operator guidance, generally 65–75ch.
- **Label** (500, 11px, 1.3, uppercase): Small metadata labels and table headings only.

### Named Rules
**The Readable Value Rule.** A status or route name must remain legible without zooming; body text never drops below 14px and supporting labels never drop below 11px.

## Layout

The application uses a 240px persistent navigation rail on desktop and a compact top bar with a slide-over navigation on smaller screens. Main content is constrained to 1440px and uses a 24px section rhythm. Configuration and monitoring screens may use wide split panes; detail content never becomes a centered marketing column.

## Elevation & Depth

Depth comes from tonal layering and one restrained shadow vocabulary. Panels use a 1px divider and a low, broad shadow only when they sit above the working canvas. Navigation and code surfaces are flat.

### Shadow Vocabulary
- **Panel** (`0 1px 3px rgba(15, 23, 42, .06), 0 8px 24px rgba(15, 23, 42, .04)`): Raised working panels.
- **Overlay** (`0 18px 48px rgba(15, 23, 42, .18)`): Dialogs and protected publish confirmation.

## Shapes

Controls and panels use 6–10px corners. Tables and editor panes keep their rectangular edges. Borders are structural and use #D7DEE9; no colored side rails are used to imply emphasis.

## Components

### Buttons
- **Shape:** 7px radius, 40–44px height.
- **Primary:** Cobalt fill with white text; hover deepens to cobalt strong.
- **Secondary:** White surface with graphite border; hover uses a pale cobalt tint.
- **Ghost:** Transparent with a visible hover surface; used for low-priority navigation and dismissal.
- **Focus:** 2px cobalt outline with a 2px offset.

### Cards / Containers
- **Corner Style:** 8px.
- **Background:** Surface white against the canvas.
- **Shadow Strategy:** Panel shadow only when the container is raised.
- **Border:** 1px divider.
- **Internal Padding:** 20–24px, reduced to 16px on compact rows.

### Inputs / Fields
- **Style:** White background, 1px divider, 7px radius, 44px minimum height.
- **Focus:** Cobalt border and a 3px translucent cobalt ring.
- **Error / Disabled:** Red border with explicit recovery text; disabled controls retain readable labels at reduced opacity.

### Navigation

The rail is graphite with a compact product mark, grouped task areas, and a persistent data-plane health indicator. Active navigation uses a cobalt 3px inset marker and a low-opacity cobalt surface. Labels use sentence case and stay visible; icons reinforce but never replace them.

## Do's and Don'ts

### Do:
- **Do** put route configuration, draft status, validation, and publish actions within one obvious working path.
- **Do** show freshness and source of operational data beside the values it qualifies.
- **Do** use tabular alignment for resources, endpoints, versions, and metrics.
- **Do** keep future topology and traffic monitoring as first-class navigation destinations.

### Don't:
- **Don't** use magazine/editorial compositions, oversized serif headlines, or decorative grain.
- **Don't** hide a critical status behind color alone or behind a secondary page.
- **Don't** use tiny uppercase labels as the primary way to understand a workflow.
- **Don't** use “Signal Desk” as a product or console name.
