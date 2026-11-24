// SVGO settings for the Tatva drawings (ICON_SPECIFICATION.md section 10). Keeps viewBox and the
// stroke cap, join and miter-limit attributes; strips metadata, comments and editor namespaces;
// two-decimal path data; never merges paths or leaves a transform.
export default {
  multipass: true,
  floatPrecision: 2,
  plugins: [
    {
      name: 'preset-default',
      params: {
        overrides: {
          // stroke-miterlimit="4" is the SVG default, but the spec keeps it written out.
          removeUnknownsAndDefaults: { defaultAttrs: false, keepRoleAttr: true },
          removeUselessStrokeAndFill: false,
          mergePaths: false,
          convertShapeToPath: false,
          moveElemsAttrsToGroup: false,
          moveGroupAttrsToElems: false,
          collapseGroups: true,
          convertPathData: { floatPrecision: 2, makeArcs: false, forceAbsolutePath: true },
          convertColors: { currentColor: true },
        },
      },
    },
    'removeDimensions',
    'removeStyleElement',
    'removeScripts',
    'removeRasterImages',
    { name: 'removeAttrs', params: { attrs: ['class', 'style', 'id', 'data-.*'] } },
  ],
};
