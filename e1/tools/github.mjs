// Ticket 09: list_deploys, shaped as GitHub's REST API answers GET /repos/{owner}/{repo}/deployments for the
// store's repository, and search_plugin_issues, shaped as GET /search/issues answers for the Razorpay plugin's
// repository. The backend answers raw records (e1/store.mjs), plugin updates among the deploys; this gives them
// GitHub's field names and UTC date-times. tests/fixtures/github-docs.json holds the doc fields they must match.
import { requireThat } from '../../db/benchmark/contracts.mjs';
import { CURSOR, defineTool, fail, listPage, note } from './core.mjs';
import { storeTime } from '../world.mjs';

const object = properties => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
// GitHub's date-time: ISO 8601 in UTC with a Z.
const utc = unix => `${storeTime(unix, 0)}Z`;

// The 8-field row (section 3 item 1); creator is GitHub's simple user, cut to its login and type.
export const deployRow = d => ({ id: d.id, sha: d.sha, ref: 'main', task: 'deploy', environment: 'production',
  description: d.description, creator: { login: d.creator, type: 'User' }, created_at: utc(d.at) });

// The 10-field search row; labels are cut to their names, as the deploy's creator is to its login.
export const issueRow = i => ({ html_url: i.html_url, number: i.number, title: i.title, labels: i.labels.map(name => ({ name })),
  state: i.state, comments: i.comments, created_at: utc(i.created_at), updated_at: utc(i.updated_at),
  closed_at: i.closed_at === null ? null : utc(i.closed_at), body: i.body });

export const GITHUB_TOOLS = Object.freeze([
  defineTool({
    name: 'list_deploys',
    description: 'Deploys of the store\'s code to production, from its GitHub repository, as of now, oldest first, 20 a page. Plugins live in the repository, so a plugin update is a deploy. Times are UTC.',
    schema: object({ cursor: CURSOR }),
    handler: async (args, { backend, now }) => listPage({
      tool: 'list_deploys', args, now, project: deployRow, wrap: rows => rows,
      fetch: async ({ count, skip }) => {
        const reply = await backend.listDeploys({ per_page: count, offset: skip });
        return reply.ok ? { ...reply, body: { items: reply.body } } : reply;
      },
    }),
  }),
  defineTool({
    name: 'search_plugin_issues',
    // The example query names no cause's symptom, so the description cannot steer a search.
    description: 'Searches the GitHub issues of Razorpay\'s WooCommerce plugin (razorpay/razorpay-woocommerce), each as of now, oldest first, 20 a page, with total_count. q holds words, and an issue matches when each word begins a word of its title or body; is:open, is:closed, is:issue and repo:razorpay/razorpay-woocommerce are the only qualifiers, and AND, OR and NOT are not taken. Issues are public reports from other stores, not this store\'s records. Times are UTC.',
    schema: object({ q: { type: 'string', description: 'Words to search for, for example: settings page slow' }, cursor: CURSOR }),
    handler: async (args, { backend, now }) => {
      let total = 0;
      return listPage({
        tool: 'search_plugin_issues', args, now, project: issueRow,
        wrap: rows => ({ total_count: total, incomplete_results: false, items: rows }),
        // Only an invalid query is the model's to fix; any other refusal of a validated call is a harness error.
        refused: error => {
          requireThat(error.message === 'Validation Failed', `search_plugin_issues: the backend refused a validated query: ${error.message}`);
          return fail(error, note('search_query', { field: 'q', tool: 'search_plugin_issues' }));
        },
        fetch: async ({ count, skip }) => {
          const reply = await backend.searchIssues({ q: args.q, per_page: count, offset: skip });
          if (reply.ok) total = reply.body.total_count;
          return reply.ok ? { ...reply, body: { items: reply.body.items } } : reply;
        },
      });
    },
  }),
]);
