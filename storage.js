const fs = require('fs');
const path = require('path');

function createStore(dir, file, fallback) {
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, file);
  const read = () => {
    try { return JSON.parse(fs.readFileSync(target, 'utf8')); }
    catch (error) {
      if (error.code === 'ENOENT') return structuredClone(fallback);
      try {
        const recovered = JSON.parse(fs.readFileSync(`${target}.bak`, 'utf8'));
        console.error(`Recovered ${file} from its backup:`, error.message);
        return recovered;
      } catch {
        throw new Error(`Cannot read ${file}; repair the JSON before starting the bot.`, { cause: error });
      }
    }
  };
  let data = read();
  return {
    get data() { return data; },
    set data(value) { data = value; },
    reload() { data = read(); return data; },
    save() {
      const temporary = `${target}.${process.pid}.tmp`;
      try {
        fs.writeFileSync(temporary, JSON.stringify(data, null, 2), 'utf8');
        if (fs.existsSync(target)) {
          // Never replace a healthy backup with a damaged source file.
          try { JSON.parse(fs.readFileSync(target, 'utf8')); fs.copyFileSync(target, `${target}.bak`); }
          catch (error) { if (!(error instanceof SyntaxError)) throw error; }
        }
        fs.renameSync(temporary, target);
      } catch (error) {
        fs.rmSync(temporary, { force: true });
        throw new Error(`Could not save ${file}: ${error.message}`, { cause: error });
      }
    },
  };
}

module.exports = { createStore };
