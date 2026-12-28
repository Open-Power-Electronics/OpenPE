import { useMemo } from 'react';
import { child, children, num, val, type SExpr } from '@/lib/kicad/sexpr';
import { partFields } from '@/lib/library/catalog';
import type { Part } from '@/lib/circuit';
import { symbolRole, symbolRoles } from '@/lib/schematic/symbol-role';
import SchematicSelectionPaint from './SchematicSelectionPaint';
import {
  hiddenGraphic,
  pinInverted,
  pinStrokeLength,
  symbolArc,
  symbolArtwork,
} from '../drawing/symbols';
import { schematicSymbolStrokeWidth } from './schematic-stroke';
export function arcPath(n: SExpr) {
  return symbolArc(n).path;
}
type Props = {
  library: SExpr;
  tagColor?: string;
  part?: Part;
  showPinNames?: boolean;
  showPinNumbers?: boolean;
  unit?: number;
  orientation?: { rotation: number; mirror?: 'x' | 'y' };
};

export function PinStroke({ shape, length }: { shape: string; length: number }) {
  const inverted = pinInverted(shape);
  return (
    <>
      <line data-vector-ink x2={pinStrokeLength(shape, length)} />
      {inverted && <circle data-vector-ink cx={length - 0.6} r={0.6} />}
      {['clock', 'inverted_clock', 'clock_low', 'edge_clock_high'].includes(shape) && (
        <path d={`M ${length} -0.7 l 0.9 0.7 l -0.9 0.7`} />
      )}
      {['input_low', 'clock_low'].includes(shape) && (
        <path d={`M ${length - 1.2} 0 v -0.8 l 1.2 0.8`} />
      )}
      {shape === 'output_low' && <path d={`M ${length - 1.2} 0 l 1.2 -0.8 v 0.8`} />}
      {shape === 'non_logic' && <path d={`M ${length - 0.6} -0.6 l 1.2 1.2 m 0 -1.2 l -1.2 1.2`} />}
    </>
  );
}

export default function SymbolGraphic({ selected, ...props }: Props & { selected?: boolean }) {
  const { library, part, unit, orientation, showPinNames, showPinNumbers } = props;
  const role = symbolRole(library, part);
  const voltageSource = symbolVoltageSource(library, part);
  const graphic = useMemo(() => {
    return symbolGraphic({ ...props, role, voltageSource });
  }, [
    library,
    unit,
    role,
    voltageSource,
    orientation?.rotation,
    orientation?.mirror,
    showPinNames,
    showPinNumbers,
  ]);
  return selected === undefined ? (
    graphic
  ) : (
    <SchematicSelectionPaint selected={selected} tagColor={props.tagColor}>{graphic}</SchematicSelectionPaint>
  );
}

/** The source mark changes preview bounds; keep its projection shared with drawing. */
export function symbolVoltageSource(library: SExpr, part?: Part) {
  return (
    ((part && partFields(part)['Sim.Device']) ||
      val(
        children(library, 'property').find((p) => val(p) === 'Sim.Device'),
        2,
      )) === 'V'
  );
}

function symbolGraphic({
  library,
  unit = 1,
  orientation,
  showPinNames = true,
  showPinNumbers = true,
  role,
  voltageSource,
}: Props & { role: ReturnType<typeof symbolRole>; voltageSource: boolean }) {
  // Counter-transform glyphs around their anchors; geometry still follows the instance.
  const upright = (x: number, y: number, vertical = false) => {
    if (!orientation && !vertical) return undefined;
    const unmirror =
      orientation?.mirror === 'y'
        ? ' scale(-1 1)'
        : orientation?.mirror === 'x'
          ? ' scale(1 -1)'
          : '';
    return `translate(${x} ${y}) rotate(${orientation?.rotation ?? 0})${unmirror}${vertical ? ' rotate(-90)' : ''} translate(${-x} ${-y})`;
  };
  const artwork = symbolArtwork(library, unit);
  const sourceCircle = voltageSource && artwork.sourceCircle;
  return (
    <g
      className="symbol-graphic"
      data-symbol-role={role}
      aria-label={symbolRoles[role].label}
      color={`var(${symbolRoles[role].color})`}
      fill="none"
      stroke="currentColor"
      strokeWidth={schematicSymbolStrokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {artwork.parts.map(({ node: n, shape: graphic, strokeDasharray, fill, accelerated }, i) => {
        if (graphic?.kind === 'polyline')
          return (
            <polyline
              key={i}
              data-vector-ink
              fill={fill}
              strokeDasharray={strokeDasharray}
              points={graphic.points.map(({ x, y }) => `${x},${y}`).join(' ')}
            />
          );
        if (graphic?.kind === 'rectangle') {
          const { a, b } = graphic;
          return (
            <rect
              key={i}
              data-vector-ink
              x={Math.min(a.x, b.x)}
              y={Math.min(a.y, b.y)}
              width={Math.abs(a.x - b.x)}
              height={Math.abs(a.y - b.y)}
              fill={fill}
              strokeDasharray={strokeDasharray}
            />
          );
        }
        if (graphic?.kind === 'circle')
          return (
            <circle
              key={i}
              data-vector-ink={accelerated || undefined}
              cx={graphic.center.x}
              cy={graphic.center.y}
              r={graphic.radius}
              fill={fill}
              strokeDasharray={strokeDasharray}
            />
          );
        if (graphic?.kind === 'arc')
          return (
            <path
              key={i}
              data-vector-ink={accelerated || undefined}
              d={graphic.path}
              strokeDasharray={strokeDasharray}
            />
          );
        if (graphic?.kind === 'pin') {
          const { x, y, labelAngle, length, shape } = graphic;
          const angle = (labelAngle * Math.PI) / 180;
          const name = val(child(n, 'name')),
            number = val(child(n, 'number'));
          const labelSize = (field: 'name' | 'number') => {
            const effects = child(child(n, field) ?? [], 'effects');
            return child(child(effects ?? [], 'font') ?? [], 'size');
          };
          const nameFont = labelSize('name');
          const nameSize = nameFont ? num(nameFont) : 1;
          const numberX = x + (length * Math.cos(angle)) / 2;
          const numberY = y - (length * Math.sin(angle)) / 2;
          const direction = (((labelAngle + (orientation?.rotation ?? 0)) % 360) + 360) % 360;
          const vertical = direction % 180 !== 0;
          // Place names inside the symbol along the pin, with upright
          // lettering even when the symbol has been rotated or mirrored.
          const flipped = orientation?.mirror === (vertical ? 'x' : 'y');
          const nameAnchor = direction < 180 !== flipped ? 'start' : 'end';
          const nameX = x + (length + 0.7) * Math.cos(angle);
          const nameY = y - (length + 0.7) * Math.sin(angle);
          const numberFont = role === 'marker' && labelSize('number');
          return (
            <g key={i}>
              <g transform={`translate(${x} ${y}) rotate(${-labelAngle})`}>
                <PinStroke length={length} shape={shape} />
              </g>
              {showPinNumbers &&
                number &&
                (role !== 'marker' ||
                  (!hiddenGraphic(child(library, 'pin_numbers')) &&
                    (!numberFont || num(numberFont) > 0))) && (
                  <text
                    x={numberX}
                    y={numberY}
                    transform={upright(numberX, numberY)}
                    dx={vertical ? -0.5 : 0}
                    dy={vertical ? 0 : -0.5}
                    textAnchor={vertical ? 'end' : 'middle'}
                    dominantBaseline={vertical ? 'central' : undefined}
                    fill="var(--schematic-pin-number)"
                    stroke="none"
                    fontSize="0.9"
                  >
                    {number}
                  </text>
                )}
              {showPinNames &&
                !hiddenGraphic(child(library, 'pin_names')) &&
                name &&
                name !== '~' &&
                nameSize > 0 && (
                  <text
                    x={nameX}
                    y={nameY}
                    transform={upright(nameX, nameY, vertical)}
                    textAnchor={nameAnchor}
                    dominantBaseline="central"
                    fill="var(--schematic-pin-name)"
                    stroke="none"
                    fontSize={nameSize}
                  >
                    {name.replace(/^~\{(.*)\}$/, '$1')}
                  </text>
                )}
            </g>
          );
        }
        if (n[0] === 'text')
          return (
            <text
              key={i}
              x={num(child(n, 'at'))}
              y={-num(child(n, 'at'), 2)}
              transform={upright(num(child(n, 'at')), -num(child(n, 'at'), 2))}
              fill="var(--schematic-note)"
              stroke="none"
              fontSize="1.27"
              textAnchor="middle"
              dominantBaseline="central"
            >
              {val(n)}
            </text>
          );
        return null;
      })}
      {sourceCircle &&
        (() => {
          const x = num(child(sourceCircle, 'center'));
          const y =
            -num(child(sourceCircle, 'center'), 2) + num(child(sourceCircle, 'radius')) * 0.61;
          return (
            <text
              data-source-mark="voltage"
              x={x}
              y={y}
              transform={upright(x, y)}
              textAnchor="middle"
              dominantBaseline="central"
              fontSize="1.15"
              fill="currentColor"
              stroke="none"
            >
              V
            </text>
          );
        })()}
    </g>
  );
}
