import { spawn } from 'node:child_process';
import { mkdir, readFile, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Settings } from '../lib/config.js';
import { modelFiles } from '../lib/model-files.mjs';
import { RecommendedModels } from '../lib/recommended-models.mjs';

const { values: options } = parseArgs({ options: { 'models-root': { type: 'string' } } });
const modelsRoot = resolve(options['models-root'] ?? join(homedir(), 'Models'));
const profile = new Settings();
const catalog = new URL('../lib/recommended-models.json', import.meta.url);
const modelIds = ['qwen-turbo-gguf', 'krea-turbo-heretic-portable'];
const controller = new AbortController();
process.once('SIGINT', () => controller.abort());
process.once('SIGTERM', () => controller.abort());

async function installRuntime(root) {
  const setup = fileURLToPath(new URL('./setup.py', import.meta.url));
  const python = process.platform === 'win32' ? 'python' : 'python3';
  await new Promise((done, fail) => {
    const child = spawn(python, ['-B', setup, root, '--portable-only'], {
      stdio: 'inherit',
      signal: controller.signal,
    });
    child.once('error', fail);
    child.once('close', (code, signal) => {
      if (code === 0) done();
      else fail(Error(`Image runtime installation exited with ${signal ?? code}.`));
    });
  });
  return JSON.parse(await readFile(join(root, 'receipt.json'), 'utf8'));
}

async function restore() {
  await mkdir(modelsRoot, { recursive: true });
  const root = await realpath(modelsRoot);
  const downloader = new RecommendedModels(catalog, root);
  const { models } = await downloader.catalog();
  const presets = modelIds.map(id => models.find(model => model.id === id));
  const names = new Set(presets.flatMap(model => model.files.map(file => file.name)));
  const { files, warnings } = await modelFiles(root, names);
  for (const warning of warnings) console.warn(warning);

  await profile.init();
  const runtime = await installRuntime(join(profile.root, 'engine'));
  const restored = [];
  for (const model of presets) {
    const paths = {};
    const directory = join(root, model.id);
    for (const file of model.files) {
      controller.signal.throwIfAborted();
      const candidates = files.get(file.name)?.values() ?? [];
      for (const candidate of candidates) {
        const identity = [file, ...(file.localAlternates ?? [])].find(spec => spec.size === candidate.bytes);
        if (!identity) continue;
        console.log(`Verifying ${candidate.path}`);
        try {
          await downloader.digest(candidate.path, {name: file.name, ...identity}, controller.signal);
          paths[file.role] = candidate.path;
          break;
        } catch (error) {
          controller.signal.throwIfAborted();
          console.warn(error.message);
        }
      }
      if (paths[file.role]) continue;
      await mkdir(directory, { recursive: true });
      if (await realpath(directory) !== directory) throw Error(`Model directory is a symbolic link: ${directory}`);
      console.log(`Downloading or resuming ${file.name} (${(file.size / 2 ** 30).toFixed(2)} GiB)`);
      const progress = { received: 0 };
      const interval = setInterval(() => console.log(`${file.name} · ${Math.floor(100 * progress.received / file.size)}%`), 30000);
      try {
        paths[file.role] = await downloader.download(file, directory, controller.signal, progress);
      } finally {
        clearInterval(interval);
      }
    }
    restored.push({ id: model.id, name: model.name, ...model.settings, ...paths, enabled: true });
  }

  controller.signal.throwIfAborted();
  const settings = profile.value;
  await profile.save({
    ...settings,
    ...runtime,
    profiles: [...settings.profiles.filter(model => !modelIds.includes(model.id)), ...restored],
    defaults: { photograph: modelIds[0], edit: modelIds[0], art: modelIds[1] },
    defaultQuality: { photograph: 'turbo', edit: 'turbo', art: 'turbo' },
  });
  console.log('Ready. Qwen Turbo is the default for photo and edit. Krea Turbo handles art.');
}

try {
  await restore();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
