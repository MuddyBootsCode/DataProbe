// Keep the backend allowlist aligned with the exact installed Free Solid catalog.
import { fas } from '@fortawesome/free-solid-svg-icons';
import { writeFileSync } from 'node:fs';
const names=[...new Set(Object.values(fas).map(icon=>icon.iconName))].sort();
writeFileSync(new URL('../crates/dataprobe-core/src/free-icons.json',import.meta.url),JSON.stringify(names)+'\n');
console.log(`Synchronized ${names.length} Font Awesome Free Solid icons.`);
