# Technical Design

## Visual architecture

- CSS tokens remain the single runtime source in `web/src/styles/globals.css` and are mirrored in Tailwind's semantic color and font mappings.
- Shared components (`AppShell`, `PageHeading`, `Button`, `Field`, `Panel`, `Badge`) define the new operating grammar so page-level features inherit consistent states.
- Desktop uses a 240px graphite navigation rail; mobile uses the existing slide-over behavior.
- Configuration and monitoring features retain their existing React Query/API behavior. Only composition-facing classes and copy are changed.

## Design direction

“The Control Room Instrument Panel”: light high-contrast workspace, dark navigation rail, cobalt action color, semantic teal/amber/red state colors, IBM Plex Sans for UI text, IBM Plex Mono for exact identifiers and measurements.

## Future extension points

- `/topology` is reserved in the primary navigation as a clearly marked future destination without inventing an unavailable feature.
- Traffic metrics remain a first-class item and can grow into real-time request volume and upstream/downstream visualization without changing the shell.
