export default function Logo({ size = 30, loading = false }: { size?: number; loading?: boolean }) {
  return (
    <span
      className={loading ? 'openpe-logo loading-mark' : 'openpe-logo'}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <span className="openpe-logo-body" />
      <span className="openpe-logo-signal">{loading && <span className="loading-signal" />}</span>
    </span>
  );
}
