/** Head of every shader. Loops are bound by the uniform uJeden (always 1) where the D3D compiler would otherwise unroll them for seconds. */
export const NAGLOWEK =
  '#version 300 es\nprecision highp float;precision highp int;precision highp sampler2D;precision highp sampler3D;precision highp sampler2DShadow;\n';
