import type { EqSettings } from './types';

export interface AutoEqProfile {
  id: string;
  name: string;
  category: 'Reference' | 'TWS / Wireless' | 'Over-Ear Audiophile' | 'IEM';
  /** 5-band Harman target compensation in dB at [60Hz, 230Hz, 910Hz, 3.6kHz, 14kHz] */
  bands: [number, number, number, number, number];
  note: string;
}

export const AUTOEQ_PROFILES: AutoEqProfile[] = [
  {
    id: 'none',
    name: 'Off (Direct / Custom EQ)',
    category: 'Reference',
    bands: [0, 0, 0, 0, 0],
    note: 'No headphone compensation applied',
  },
  {
    id: 'airpods-pro-2',
    name: 'Apple AirPods Pro (2nd Gen)',
    category: 'TWS / Wireless',
    bands: [1.5, -1.0, 0.5, 2.0, 2.5],
    note: 'Harman IE 2019 — opens upper treble air & tightens upper-bass warmth',
  },
  {
    id: 'airpods-max',
    name: 'Apple AirPods Max',
    category: 'TWS / Wireless',
    bands: [-1.5, 0.5, 2.5, 3.0, -1.0],
    note: 'Harman OE — restores ear-gain presence around 1–3.6 kHz',
  },
  {
    id: 'sony-wh1000xm5',
    name: 'Sony WH-1000XM5',
    category: 'TWS / Wireless',
    bands: [-3.5, -4.5, 1.0, 3.5, 2.0],
    note: 'Harman OE — tames stock 200 Hz mid-bass bloom & lifts vocal clarity',
  },
  {
    id: 'sony-wf1000xm5',
    name: 'Sony WF-1000XM5',
    category: 'TWS / Wireless',
    bands: [-1.0, -2.0, 0.5, 2.5, 3.0],
    note: 'Harman IE — balances warm low-mids with crisp cymbal extension',
  },
  {
    id: 'bose-qc-ultra',
    name: 'Bose QuietComfort Ultra',
    category: 'TWS / Wireless',
    bands: [-3.0, -2.5, 1.5, 1.5, -0.5],
    note: 'Harman OE — tightens sub/mid-bass shelf for neutral studio balance',
  },
  {
    id: 'sennheiser-hd600',
    name: 'Sennheiser HD 600 / HD 650',
    category: 'Over-Ear Audiophile',
    bands: [5.5, -1.0, 0.0, -0.5, 2.0],
    note: 'Harman OE — extends open-back sub-bass roll-off & adds subtle air',
  },
  {
    id: 'beyerdynamic-dt770',
    name: 'Beyerdynamic DT 770 / DT 990 Pro',
    category: 'Over-Ear Audiophile',
    bands: [1.0, -1.5, 1.5, 0.5, -4.5],
    note: 'Harman OE — smooths classic Beyer treble peak for fatigue-free sessions',
  },
  {
    id: 'ath-m50x',
    name: 'Audio-Technica ATH-M50x',
    category: 'Over-Ear Audiophile',
    bands: [-1.5, -2.5, 2.0, 1.0, -1.5],
    note: 'Harman OE — evens V-shaped studio monitor curve',
  },
  {
    id: 'hifiman-sundara',
    name: 'HiFiMAN Sundara / Edition XS',
    category: 'Over-Ear Audiophile',
    bands: [4.5, 0.5, 0.0, 1.5, -1.0],
    note: 'Harman OE — adds planar slam at 60 Hz while keeping airy staging',
  },
  {
    id: 'moondrop-blessing-3',
    name: 'Moondrop Blessing 3 / Aria',
    category: 'IEM',
    bands: [2.5, 0.5, -0.5, -1.0, 1.0],
    note: 'Harman IE — enriches sub-bass weight & relaxes upper-mid forwardness',
  },
  {
    id: 'warm-vinyl-analog',
    name: 'Warm Analog Vinyl Stage',
    category: 'Reference',
    bands: [2.5, 1.5, 0.5, -0.5, -1.5],
    note: 'Gentle RIAA-inspired warmth with silky rolled-off digital glare',
  },
];

export function getAutoEqProfile(
  id: string | undefined,
  custom?: { name: string; bands: number[] },
): AutoEqProfile {
  if (id === 'custom' && custom && Array.isArray(custom.bands) && custom.bands.length === 5) {
    return {
      id: 'custom',
      name: custom.name,
      bands: custom.bands.map((b) => Number(b) || 0),
      note: `AutoEQ catalog · ${custom.name}`,
    } as AutoEqProfile;
  }
  return AUTOEQ_PROFILES.find((p) => p.id === id) || AUTOEQ_PROFILES[0];
}

/**
 * Combines manual 5-band EQ + selected AutoEQ headphone profile and computes
 * an automatic negative preamp offset when any band boosts above 0 dB so the
 * WebAudio biquad chain never clips digital full-scale.
 */
export function computeEffectiveEq(
  eq: EqSettings,
  autoEqId?: string,
  autoEqCustom?: { name: string; bands: number[] },
): EqSettings {
  const profile = getAutoEqProfile(autoEqId, autoEqCustom);
  const hasProfile = profile.id !== 'none';
  const enabled = Boolean(eq.enabled || hasProfile);
  if (!enabled) {
    return { enabled: false, bands: [0, 0, 0, 0, 0], preamp: 0 };
  }
  const bands = [0, 1, 2, 3, 4].map((i) => {
    const manual = eq.enabled ? (Number(eq.bands[i]) || 0) : 0;
    const comp = hasProfile ? profile.bands[i] : 0;
    return Math.max(-12, Math.min(12, Math.round((manual + comp) * 2) / 2));
  });
  const peakBoost = Math.max(0, ...bands);
  const manualPreamp = Number(eq.preamp) || 0;
  // Automatic headroom guard: attenuate by 65% of max positive boost so peaks stay clean
  const autoHeadroom = peakBoost > 0 ? -Math.min(6, Number((peakBoost * 0.65).toFixed(2))) : 0;
  const preamp = Math.max(-12, Math.min(6, manualPreamp + autoHeadroom));
  return { enabled: true, bands, preamp };
}
