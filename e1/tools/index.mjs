// E1's toolset (section 3 decision 2): every tool built so far, in the order the model is shown them, and the one
// hash that versions them (section 3 item 11). 19 tools here; ticket 11 adds price_orders and propose, which bring
// it to the spec's 21 (F4). The hash goes in every run log's header and in the pre-registration.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHECK_TOOLS } from './checks.mjs';
import { createToolset, toolsetHash } from './core.mjs';
import { GA4_TOOLS } from './ga4.mjs';
import { GITHUB_TOOLS } from './github.mjs';
import { MESSAGE_TOOLS } from './messages.mjs';
import { RAZORPAY_TOOLS } from './razorpay.mjs';
import { WAIT_TOOLS } from './wait.mjs';
import { WOOCOMMERCE_TOOLS } from './woocommerce.mjs';

export const TOOLS = Object.freeze([...RAZORPAY_TOOLS, ...WOOCOMMERCE_TOOLS, ...GA4_TOOLS, ...GITHUB_TOOLS, ...MESSAGE_TOOLS,
  ...CHECK_TOOLS, ...WAIT_TOOLS]);
export const TOOLSET = createToolset(TOOLS);

// Every module in this folder, this one included, by its path from the repository root.
const here = fileURLToPath(new URL('.', import.meta.url));
export const TOOL_SOURCES = Object.freeze(Object.fromEntries(readdirSync(here).filter(file => file.endsWith('.mjs')).sort()
  .map(file => [`e1/tools/${file}`, readFileSync(join(here, file), 'utf8')])));
export const TOOLSET_HASH = toolsetHash({ tools: TOOLS, sources: TOOL_SOURCES });
