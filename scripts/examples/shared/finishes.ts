// Cover colors apply to the selected stock. The mask is a display tint over copper and FR4.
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
    body: '#E4E4E4',
    accent: '#525252',
    cover: '#252525',
    mask: '#363F4A',
  },
  'usb-c-buck-boost': {
    body: '#EFEFEF',
    accent: '#242424',
    cover: '#F3F3F3',
    mask: '#295356',
  },
  'bldc-inverter': {
    body: '#202020',
    accent: '#BEBEBE',
    cover: '#494949',
    mask: '#4D3D40',
  },
  'battery-balancer': {
    body: '#414141',
    accent: '#D5D5D5',
    cover: '#E8E8E8',
    mask: '#39463C',
  },
  'synchronous-buck': { body: '#343434', accent: '#C8C8C8', cover: '#BEBEBE', mask: '#3D4F5B' },
  'active-clamp-forward': { body: '#282828', accent: '#858585', cover: '#F1F1F1', mask: '#262B30' },
  'synchronous-sepic': { body: '#B2B2B2', accent: '#484848', cover: '#3A3A3A', mask: '#4C4D40' },
  'llc-converter': {
    body: '#303030',
    accent: '#DADADA',
    cover: '#CDCDCD',
    mask: '#444157',
  },
};

export function featuredFinish(stem: string) {
  if (!Object.hasOwn(finishes, stem)) throw new Error('Missing Assembly finish for ' + stem);
  return finishes[stem as keyof typeof finishes];
}
