// The cover tint is applied to clear PMMA. The mask is a display tint over copper and FR4.
export const flybackFinish = {
  body: '#45494D',
  accent: '#C8CCCF',
  cover: '#E9EDEE',
  trim: '#343739',
  rubber: '#191B1D',
  mask: '#344D48',
};

const finishes = {
  'emc-flyback': flybackFinish,
  'boost-pfc': {
    body: '#DADBD9',
    accent: '#242628',
    cover: '#D6DADD',
    mask: '#363F4A',
  },
  'usb-c-buck-boost': {
    body: '#E8E9E7',
    accent: '#464B4E',
    cover: '#E6EAEB',
    mask: '#295356',
  },
  'bldc-inverter': {
    body: '#222426',
    accent: '#B6B9BB',
    cover: '#CDD1D3',
    mask: '#4D3D40',
  },
  'battery-balancer': {
    body: '#B2B4B3',
    accent: '#292B2C',
    cover: '#ECEDEB',
    mask: '#39463C',
  },
  'synchronous-buck': { body: '#282B2D', accent: '#C5C6C5', cover: '#E2E5E7', mask: '#3D4F5B' },
  'active-clamp-forward': { body: '#D3D5D5', accent: '#222427', cover: '#DBE0E2', mask: '#262B30' },
  'synchronous-sepic': { body: '#555759', accent: '#DFE0DD', cover: '#F0F0EE', mask: '#4C4D40' },
  'llc-converter': {
    body: '#343638',
    accent: '#D2D3D1',
    cover: '#DADDE0',
    mask: '#444157',
  },
};

export function featuredFinish(stem: string) {
  if (!Object.hasOwn(finishes, stem)) throw new Error('Missing Assembly finish for ' + stem);
  return finishes[stem as keyof typeof finishes];
}
