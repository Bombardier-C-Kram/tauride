// Staging leaves .map files out, so a staged script or stylesheet must not
// point at one: the webview would fetch the app's HTML fallback instead and
// DevTools would report a source-map parse error.
const comment = /^[ \t]*(?:\/\/[#@] sourceMappingURL=\S*|\/\*[#@] sourceMappingURL=\S*[ \t]*\*\/)[ \t]*\r?\n?(?![^]*\S)/m;

const stripSourceMap = (text) => text.replace(comment, '');

module.exports = { stripSourceMap };
