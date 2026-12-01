// E1's toolset (section 3 decision 2): every tool built so far, in the order the model is shown them, and the one
// hash that versions them (section 3 item 11): the spec's 21 (F4), the helpers in its order, price_orders, wait,
// propose. The hash goes in every run log's header and in the pre-registration.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHECK_TOOLS } from './checks.mjs';
import { createToolset, toolsetHash } from './core.mjs';
import { GA4_TOOLS } from './ga4.mjs';
import { GITHUB_TOOLS } from './github.mjs';
import { MESSAGE_TOOLS } from './messages.mjs';
import { PRICE_TOOLS } from './price-orders.mjs';
import { PROPOSE_TOOLS } from './propose.mjs';
import { RAZORPAY_TOOLS } from './razorpay.mjs';
import { WAIT_TOOLS } from './wait.mjs';
import { WOOCOMMERCE_TOOLS } from './woocommerce.mjs';

export const TOOLS = Object.freeze([...RAZORPAY_TOOLS, ...WOOCOMMERCE_TOOLS, ...GA4_TOOLS, ...GITHUB_TOOLS, ...MESSAGE_TOOLS,
  ...CHECK_TOOLS, ...PRICE_TOOLS, ...WAIT_TOOLS, ...PROPOSE_TOOLS]);
export const TOOLSET = createToolset(TOOLS);

// The toolset's modules, this one included, by their path from the repository root. A fixed list, so a stray local
// file cannot change the hash; a test checks it against the folder, so a new module cannot be left out.
export const TOOL_MODULES = Object.freeze(['checks', 'core', 'ga4', 'github', 'index', 'leaks', 'messages', 'price-orders', 'pricing', 'propose', 'razorpay', 'wait',
  'woocommerce']);
const here = fileURLToPath(new URL('.', import.meta.url));
export const TOOL_SOURCES = Object.freeze(Object.fromEntries(TOOL_MODULES
  .map(name => [`e1/tools/${name}.mjs`, readFileSync(join(here, `${name}.mjs`), 'utf8')])));
export const TOOLSET_HASH = toolsetHash({ tools: TOOLS, sources: TOOL_SOURCES });
