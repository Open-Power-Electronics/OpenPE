import Logo from './Logo';

export default function LoadingSignal({ size = 16 }: { size?: number }) {
  return <Logo size={size} loading />;
}
