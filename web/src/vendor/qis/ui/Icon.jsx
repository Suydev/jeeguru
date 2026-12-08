// A player icon from the engine's iconSpec: a Phosphor font glyph, or a filled shape inline.
const Icon = ({ spec }) => (
  <i className={spec.cls} style={spec.size ? { fontSize: `${spec.size}px` } : undefined} aria-hidden="true">
    {spec.path && (
      <svg viewBox="0 0 256 256" width="1em" height="1em" fill="currentColor" style={{ display: 'block' }}>
        <path d={spec.path} />
      </svg>
    )}
  </i>
);

export default Icon;
