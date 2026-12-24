const { createHash } = require('node:crypto');
const { inflateSync } = require('node:zlib');
const { blocks, properties, number, quote, yes } = require('./records.cjs');
const { mm } = require('./pcb-records.cjs');
const { extrusion } = require('./extrusion.cjs');

const normal = (value) => number((((value % 360) + 540) % 360) - 180);
const maxFile = 32 * 1024 * 1024;

// Model file names in an AD document are metadata. We only read embedded
// streams, and derive portable package paths from the exact STEP bytes.
function readPackageModels(stream, ctx) {
  const models = new Map(),
    byOwner = new Map();
  Object.assign(ctx.stats, { bodies: 0, modelRecords: 0, models: 0, assigned: 0 });
  if (!stream) return byOwner;
  const index = blocks(stream('Models/Data') ?? Buffer.alloc(0));
  if (index.length > 2048) throw new Error('Too many embedded Altium models.');
  let remaining = 256 * 1024 * 1024;
  for (const [i, record] of index.entries()) {
    const compressed = stream('Models/' + i);
    if (!compressed?.length || !yes(record.EMBED)) {
      // The matching component body below reports each unresolved link.
      continue;
    }
    if (remaining <= 0) throw new Error('Altium models exceed 256 MiB.');
    const step = inflateSync(compressed, { maxOutputLength: Math.min(maxFile, remaining) });
    remaining -= step.length;
    if (
      !/^\s*ISO-10303-21;/i.test(step.subarray(0, 128).toString()) ||
      !/END-ISO-10303-21;\s*$/i.test(step.subarray(-256).toString())
    ) {
      ctx.warning('A non-STEP model remains in the original PcbDoc');
      continue;
    }
    const hash = createHash('sha256').update(step).digest('hex');
    if (!record.ID || (models.has(record.ID) && models.get(record.ID) !== hash))
      throw new Error('Ambiguous embedded Altium model ID.');
    models.set(record.ID, hash);
    ctx.models.set(hash, step);
  }
  const bodies = blocks(stream('ComponentBodies6/Data') ?? Buffer.alloc(0), 12);
  ctx.stats.bodies = bodies.length;
  ctx.stats.modelRecords = index.length;
  ctx.stats.models = ctx.models.size;
  ctx.stats.assigned = 0;
  for (const [data] of bodies) {
    const owner = data.readUInt16LE(7),
      end = 22 + data.readUInt32LE(18);
    if (end > data.length) throw new Error('Truncated Altium body attributes.');
    const props = properties(data.subarray(22, end));
    if (props.OVERALLHEIGHT || props['MODEL.EXTRUDED.MAXZ']) {
      const height = mm(props.OVERALLHEIGHT ?? props['MODEL.EXTRUDED.MAXZ']);
      if (height > 0) ctx.heights.set(owner, Math.max(height, ctx.heights.get(owner) || 0));
    }
    let hash = models.get(props.MODELID);
    if (!hash && owner !== 65535 && (props['MODEL.MODELTYPE'] === '0' || !props.MODELID)) {
      const n = data.readUInt32LE(end);
      if (n > 65536 || end + 4 + n * 16 > data.length) throw new Error('Invalid AD body outline.');
      const point = (off) => data.readDoubleLE(off) * 0.00000254;
      const profile = Array.from({ length: n }, (_, i) => [
        point(end + 4 + i * 16),
        point(end + 12 + i * 16),
      ]);
      const lo = mm(props['MODEL.EXTRUDED.MINZ'] ?? props.STANDOFFHEIGHT);
      const hi = mm(props['MODEL.EXTRUDED.MAXZ'] ?? props.OVERALLHEIGHT);
      if (profile.length >= 3 && lo === hi) {
        ctx.profiles.push({
          owner,
          layer: data[0],
          points: profile,
          kind: 'region',
          regionKind: 0,
          outline: true,
        });
        continue;
      }
      if (profile.length >= 3 && !data.readUInt16LE(14)) {
        const [x, y] = profile[0];
        const step = extrusion(
          profile.map(([a, b]) => [a - x, b - y]),
          lo,
          hi,
        );
        if (step) {
          remaining -= step.length;
          if (remaining < 0) throw new Error('Altium bodies exceed 256 MiB.');
          hash = createHash('sha256').update(step).digest('hex');
          ctx.models.set(hash, step);
          ctx.stats.extruded = (ctx.stats.extruded || 0) + 1;
          Object.assign(props, {
            'MODEL.2D.X': x + 'mm',
            'MODEL.2D.Y': y + 'mm',
            'MODEL.2D.ROTATION': '0',
            'MODEL.3D.DZ': '0',
            'MODEL.3D.ROTX': '0',
            'MODEL.3D.ROTY': '0',
            'MODEL.3D.ROTZ': '0',
          });
        }
      }
    }
    if (!hash || owner === 65535) {
      const name = String(props['MODEL.NAME'] || '')
        .split(/[\\/]/)
        .at(-1)
        .slice(0, 180);
      ctx.missing.push({ owner, model: name });
      ctx.warning(
        'Unresolved 3D bodies remain in the source. See import-report.json for filenames',
      );
      continue;
    }
    if (!byOwner.has(owner)) byOwner.set(owner, []);
    byOwner.get(owner).push({ hash, props });
  }
  ctx.stats.models = ctx.models.size;
  ctx.stats.bodyProfiles = ctx.profiles.length;
  return byOwner;
}

function modelAssignment({ hash, props: r }, component, thickness) {
  const back = component.LAYER?.toUpperCase() === 'BOTTOM';
  const sign = back ? -1 : 1,
    angle = sign * Number(component.ROTATION || 0);
  const x = mm(r['MODEL.2D.X']) - mm(component.X);
  const y = (mm(r['MODEL.2D.Y']) - mm(component.Y)) * sign;
  const theta = (-angle * Math.PI) / 180;
  const lx = number(x * Math.cos(theta) - y * Math.sin(theta));
  const ly = number(x * Math.sin(theta) + y * Math.cos(theta));
  const flipped = (r.BODYPROJECTION === '1') !== back;
  const dz = mm(r['MODEL.3D.DZ']);
  const z = number(flipped ? -(thickness || 1.6) - dz : dz);
  const rx = normal(-Number(r['MODEL.3D.ROTX'] || 0) - (flipped ? 180 : 0));
  const ry = normal(-Number(r['MODEL.3D.ROTY'] || 0));
  const rz = normal(
    angle -
      sign * Number(r['MODEL.2D.ROTATION'] || 0) -
      (flipped ? -1 : 1) * Number(r['MODEL.3D.ROTZ'] || 0),
  );
  const name = '${KIPRJMOD}/models/' + hash + '.step';
  return `(model ${quote(name)} (offset (xyz ${lx} ${ly} ${z})) (scale (xyz 1 1 1)) (rotate (xyz ${rx} ${ry} ${rz})))`;
}
module.exports = { readPackageModels, modelAssignment };
