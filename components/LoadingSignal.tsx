import Logo from './Logo';

export default function LoadingSignal({ size = 16 }: { size?: number }) {
  return (
    <span className="loading-mark" aria-hidden="true">
      <Logo size={size} />
      <span className="loading-signal" />
    </span>
  );
}
