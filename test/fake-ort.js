// Stands in for the vision model: reads each surface back from the shade the simulated camera painted it.
export const env = { wasm: {} };
export class Tensor { constructor(type, data) { this.data = data; } }
export const InferenceSession = { create: async () => ({ inputNames: ['x'], outputNames: ['y'],
  run: async ({ x }) => ({ y: { data: Int32Array.from({ length: 512 * 512 }, (_, i) => Math.round((x.data[i] * 0.229 + 0.485) * 255 / 80)) } }) }) };
