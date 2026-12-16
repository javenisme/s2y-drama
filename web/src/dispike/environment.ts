/** The fork builds the hosted edition by default; upstream local mode is explicitly opt-in. */
export const HOSTED = import.meta.env.VITE_DISPIKE_HOSTED !== '0';
