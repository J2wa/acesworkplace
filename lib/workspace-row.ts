// Existing SQL projections and legacy dashboard forms have different keys per
// query. Use this type at those boundaries. Parse all writes with route schemas.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>;
