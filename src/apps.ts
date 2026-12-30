/** The apps the console looks after. Add a new app here in a pull request. */
export interface App {
  id: string; // also names its Access group: app-<id>
  name: string;
  host: string; // the address people open; Cloudflare Access guards this host
  usesAi: boolean; // the app can call the shared AI key through the console
}

export const APPS: readonly App[] = [
  { id: "fxforecaster", name: "FXForecaster", host: "fxforecaster.njtek.uk", usesAi: false },
  { id: "pricepulse", name: "PricePulseIndia", host: "pricepulse-india.njtek.uk", usesAi: false },
  { id: "vakrax", name: "VakraX", host: "vakrax.njtek.uk", usesAi: false },
  { id: "liquiditylens", name: "LiquidityLens", host: "ll.njtek.uk", usesAi: false },
  { id: "rbireghelper", name: "RBIRegHelper", host: "rbireghelper.njtek.uk", usesAi: true },
  { id: "statefinances", name: "State finance scorecard", host: "statefinances.njtek.uk", usesAi: false },
  { id: "bankceosuite", name: "Bank CEO suite", host: "bankceo.njtek.uk", usesAi: false },
];

export function appById(id: string): App | undefined {
  return APPS.find((a) => a.id === id);
}

export const CONSOLE_HOST = "admin.njtek.uk";

/** The Cloudflare zone all the apps live under. */
export const ZONE = "njtek.uk";
