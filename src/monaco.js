import * as monaco from 'monaco-editor';

const base = new URL('.', document.currentScript.src);
window.MonacoEnvironment = {
  getWorker(_id, label) {
    let name = 'editor';
    if (label === 'json') name = 'json';
    else if (['css', 'scss', 'less'].includes(label)) name = 'css';
    else if (['html', 'handlebars', 'razor'].includes(label)) name = 'html';
    else if (['typescript', 'javascript'].includes(label)) name = 'typescript';
    return new Worker(new URL(`${name}.worker.js`, base));
  },
};
// Model defaults can be reapplied when editor preferences change.
monaco.editor.onDidCreateModel((model) => {
  const preserveSyntaxColours = () => {
    if (model.getOptions().bracketPairColorizationOptions.enabled) {
      model.updateOptions({
        bracketColorizationOptions: { enabled: false, independentColorPoolPerBracketType: false },
      });
    }
  };
  const listener = model.onDidChangeOptions(preserveSyntaxColours);
  model.onWillDispose(() => listener.dispose());
  preserveSyntaxColours();
});
window.monaco = monaco;
