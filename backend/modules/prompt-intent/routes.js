const { resolvePromptIntent, spec: promptIntentSpec } = require('./prompt-intent');

function installPromptRoutes({
  app,
}) {
  // Resolve a short Vietnamese request into a transparent Qwen-local edit plan.
  // This is deterministic configuration, not another remote AI service.
  app.post('/api/prompt-intent/resolve', (req, res) => {
    const result = resolvePromptIntent({
      prompt: req.body?.prompt,
      activeFeature: req.body?.activeFeature,
      targetScope: req.body?.targetScope
    });
    if (result.error) return res.status(400).json(result);
    return res.json(result);
  });

  app.get('/api/prompt-intents', (req, res) => {
    res.json({ version: promptIntentSpec.version, intents: promptIntentSpec.intents.map(({ id, label, synonyms, workflow, parameters }) => ({ id, label, synonyms, workflow, parameters })) });
  });
}

module.exports = { installPromptRoutes };
