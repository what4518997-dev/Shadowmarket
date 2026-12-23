// AWB validation + tracking URL builders per courier.
// All regexes are case-insensitive where alphanumeric, per carrier formats.
type TrackingRule = {
  pattern: RegExp;
  url: (awb: string) => string;
  label: string;
};

const TRACKING_RULES: Record<string, TrackingRule> = {
  delhivery: {
    pattern: /^\d{11,16}$/,
    url: (awb) => `https://www.delhivery.com/track/package/${awb}`,
    label: 'Delhivery',
  },
  bluedart: {
    pattern: /^\d{8,11}$/,
    url: () => 'https://www.bluedart.com/tracking',
    label: 'Blue Dart',
  },
  dtdc: {
    pattern: /^[A-Z0-9]{9,12}$/i,
    url: () => 'https://www.dtdc.com/track-your-shipment/',
    label: 'DTDC',
  },
  indiapost: {
    pattern: /^[A-Z]{2}\d{9}IN$/i,
    url: () => 'https://www.trackparcel.in/',
    label: 'India Post',
  },
  shiprocket: {
    pattern: /^[A-Z0-9-]{8,24}$/i,
    url: () => 'https://www.shiprocket.in/shipment-tracking/',
    label: 'Shiprocket',
  },
};

// Carriers without a dedicated rule fall back to Shiprocket's universal tracker.
const FALLBACK_RULE: TrackingRule = {
  pattern: /^[A-Z0-9-]{8,24}$/i,
  url: () => 'https://www.shiprocket.in/shipment-tracking/',
  label: 'Shiprocket',
};

const ruleFor = (courier: string): TrackingRule => {
  const key = String(courier || '').toLowerCase().replace(/[\s_-]/g, '');
  return TRACKING_RULES[key] ?? FALLBACK_RULE;
};

export function validateAwb(courier: string, awb: string): boolean {
  const trimmed = String(awb || '').trim();
  if (!trimmed) return false;
  return ruleFor(courier).pattern.test(trimmed);
}

export function getTrackingUrl(courier: string, awb: string): string {
  const trimmed = String(awb || '').trim();
  return ruleFor(courier).url(trimmed);
}

export function courierLabel(courier: string): string {
  return ruleFor(courier).label;
}
