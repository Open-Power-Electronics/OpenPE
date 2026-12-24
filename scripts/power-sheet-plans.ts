import type { Ports } from './power-drawings';

// Section indices refer to complete electrical regions of the pinned drawing.
export type PagePlan = {
  title: string;
  filename: string;
  sections: number[];
  ports: Ports;
};
export type Overview = {
  pages: PagePlan[];
  local?: string[];
  functions?: Record<string, string>;
};

const page = (
  title: string,
  filename: string,
  sections: number[],
  left: string,
  right: string,
): PagePlan => ({
  title,
  filename: filename + '.kicad_sch',
  sections,
  ports: [left ? left.split(' ') : [], right ? right.split(' ') : []],
});

export const plans: Record<string, Overview> = {
  'pfc-boost-stm32': {
    functions: {
      PB10: 'RELAY_INRUSH',
      PB11: 'RELAY_ON_OFF',
      PA2: 'PFC_PWM',
      PB0: 'SENSE_VOUT',
      PB1: 'SENSE_VIN',
      PA7: 'SENSE_IL',
    },
    pages: [
      page('AC input and bias', 'ac-input', [], '', 'L N GND_311V'),
      page(
        'Input rectifier',
        'lf_rectifier',
        [],
        'L N RELAY_ON_OFF RELAY_INRUSH',
        'DC_311V GND_311V',
      ),
      page(
        'Boost power',
        'pfc',
        [],
        'DC_311V GND_311V GATE_BOOST',
        'VIN_RAW VOUT_RAW GND_380V DC_380V',
      ),
      page(
        'Sensing and drive',
        'sensing',
        [],
        'VIN_RAW VOUT_RAW GND_380V GND_311V',
        'PFC_PWM SENSE_VOUT SENSE_VIN SENSE_IL GATE_BOOST',
      ),
      page('Controller', 'mcu', [], 'PA2 PB0 PB1 PA7 PB11 PB10', 'PB12 PB8 PB9 PB5 PB4 PB3 PA15'),
      page('Peripherals', 'peripherals', [], 'PB12 PB8 PB9 PB5 PB4 PB3 PA15', ''),
    ],
  },
  'usb-c-buck-boost': {
    pages: [
      page(
        'USB-C input',
        'usb-input',
        [0, 1, 2, 14, 17],
        'PD_RST I2C_SCL I2C_SDA',
        'VIN VBUS PD_ALERT USB_DP USB_DM 3V3 PD_VDD',
      ),
      page(
        'Power bridge',
        'power-bridge',
        [7],
        'VIN BB_HDRV1 BB_LDRV1 BB_SW1 BB_CS',
        'VOUT BB_HDRV2 BB_LDRV2 BB_SW2',
      ),
      page(
        'Output switch',
        'output-switch',
        [10, 11, 9, 8],
        'VOUT VIN OUT_OFF I2C_SCL I2C_SDA',
        'VOUT_SH BB_ISP BB_ISN BB_FB VG_IN',
      ),
      page(
        'Regulation',
        'regulation',
        [6],
        'VIN VOUT VOUT_SH BB_ISP BB_ISN BB_FB BB_CS BB_VINP',
        'BB_EN BB_HDRV1 BB_LDRV1 BB_HDRV2 BB_LDRV2 BB_SW1 BB_SW2 BB_VCC',
      ),
      page(
        'Digital control',
        'digital-control',
        [3, 4, 5],
        'BB_EN USB_DP USB_DM PD_ALERT PD_RST',
        'I2C_SCL I2C_SDA OUT_OFF ENC_A ENC_B ENC_SW LED_PD LED_OUT',
      ),
      page(
        'User interface',
        'user-interface',
        [12, 13, 15, 16, 18],
        'I2C_SCL I2C_SDA ENC_A ENC_B ENC_SW LED_PD LED_OUT',
        'VBUS VIN 3V3 PD_VDD VG_IN BB_VCC BB_VINP',
      ),
    ],
  },
  'bldc-inverter': {
    pages: [
      page('DC bus and bias', 'dc-bus', [0, 2, 1, 12, 16, 15], '', '3V3 VM 12V VM_F'),
      page(
        'Motor control',
        'motor-control',
        [3, 4, 10, 13, 14],
        '3V3 DRV_EN PWM_U PWM_V PWM_W ISENSE_U ISENSE_V ISENSE_W',
        'VM_SENSE TEMP ENC_CS ENC_CLK ENC_DO',
      ),
      page(
        'Motor interface',
        'motor-interface',
        [8, 9, 11],
        'VM_SENSE TEMP ENC_CS ENC_CLK ENC_DO VM_F',
        'PHASE_U PHASE_V PHASE_W',
      ),
      ...['U', 'V', 'W'].map((phase, i) =>
        page(
          'Phase ' + phase,
          'phase-' + phase.toLowerCase(),
          [5 + i],
          'VM 12V DRV_EN PWM_' + phase,
          'PHASE_' + phase + ' ISENSE_' + phase,
        ),
      ),
    ],
  },
  'llc-converter': {
    local: ['HS', 'LS', 'OC', 'Opc+', 'SEC_3', 'SEC_5'],
    pages: [
      page(
        'Input and precharge',
        'precharge',
        [0],
        '+HV_in -HV_in +12V_sw OTP_FET',
        '+HV -HV_pc +12V_HS +12V_IN',
      ),
      page(
        'Resonant stage',
        'resonant-stage',
        [2],
        '+HV -HV_pc +12V_HS +12V_IN HS LS +9V',
        'SEC_3 SEC_5 GND +24V 24V_TP OC Opc+',
      ),
      page('Synchronous Rectification', 'Synchronous Rectification', [], 'SEC_3 SEC_5 GND', ''),
      page('LLC control', 'llc-control', [1], '+HV -HV_pc +12V_IN OC Opc+', 'HS LS'),
      page('Bias and protection', 'bias-protection', [3, 4], '+24V +9V', '+12V_sw OTP_FET'),
      page('Harness and winding', 'harness', [5], '+HV_in -HV_in 24V_TP', ''),
    ],
  },
};
