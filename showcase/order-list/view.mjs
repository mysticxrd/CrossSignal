// What the page says in each state. `off` holds the orders the merchant unticked. The build copies this file into the page.
const rupees = paise => '₹' + Math.round(paise / 100).toLocaleString('en-IN');
const count = n => n === 1 ? '1 order' : `${n} orders`;
const chosen = (D, off) => D.orders.filter(o => !off.has(o.id));
const worth = orders => orders.reduce((total, o) => total + o.paise, 0);

// The parts that change as orders are ticked and unticked.
export const choice = (D, off) => {
  const orders = chosen(D, off);
  return { ready: orders.length > 0, button: `Mark ${count(orders.length)} as paid`, effect: orders.length ? `Adds ${rupees(worth(orders))} to your revenue. Nobody is charged again. It won’t fix the cause.` : 'Tick at least one order to mark it as paid.' };
};

const words = {
  open: D => ({ title: `${D.orders.length} paid orders show as unpaid in your store`, text: `<p>In the 24 hours to ${D.until}, revenue was ${rupees(D.gap)} (${D.pct}%) lower than a week earlier. These orders explain ${rupees(D.stuck)}. The other ${rupees(D.unexplained)} is unexplained.</p>
<p class="ask"><b>Did you refund any of these, even partly? Untick them.</b> We can miss part refunds.</p>` }),
  // An approval counts from the hour it is given, as on the merchant dashboard, so the day of the drop keeps its figure.
  done: (D, off) => {
    const orders = chosen(D, off), kept = D.orders.filter(o => off.has(o.id)).map(o => '#' + o.id).join(', ');
    return { title: `${count(orders.length)} marked as paid`, text: `<p>This adds ${rupees(worth(orders))} to your store’s revenue from now on. The ${rupees(D.counted)} it counted in the 24 hours to ${D.until} stays the same.</p>
<p>${kept ? `You left ${kept} as unpaid. ` : ''}Ask whoever runs your website to check the messages from Razorpay, or more orders could get stuck. ${rupees(D.unexplained)} of the drop is still unexplained.</p>` };
  },
  left: D => ({ title: 'Nothing was changed', text: `<p>Customers have paid for these ${count(D.orders.length)}, but your store still shows them as unpaid.</p>` }),
};

export function view(D, state, off = new Set()) {
  const { title, text } = words[state](D, off), open = state === 'open', now = choice(D, off);
  const row = ({ id, time, paise }) => {
    const paid = state === 'done' && !off.has(id), name = `<span>#${id} <small>${time}</small></span>`;
    return `<tr><td>${open ? `<label><input type="checkbox" value="${id}"${off.has(id) ? '' : ' checked'}>${name}</label>` : name}</td><td class="time">${time}</td>${open ? '' : `<td${paid ? '' : ' class="hot"'}>${paid ? 'Paid' : 'Unpaid'}</td>`}<td class="n">${rupees(paise)}</td></tr>`;
  };
  return `<h1 tabindex="-1">${title}</h1>
${text}
<table><thead><tr><th>Order<small>, placed on ${D.placed}</small></th><th class="time">Placed on ${D.placed}</th>${open ? '' : '<th>Your store</th>'}<th class="n">Amount</th></tr></thead><tbody>${D.orders.map(row).join('')}</tbody></table>
${open ? `<p class="soft">The likely cause is that messages from Razorpay stopped reaching your store. Until they arrive again, more orders could get stuck.</p>
<div class="acts"><button data-to="done">${now.button}</button><button class="quiet" data-to="left">Leave as they are</button><p class="soft" id="effect" role="status">${now.effect}</p></div>` : '<p><button class="quiet" data-to="open">Restart the demo</button></p>'}
<details><summary>What we checked</summary><ul>${D.steps.map(s => `<li><b>${s.checked}.</b> ${s.learned}</li>`).join('')}</ul>
<p><b>Likely cause, not confirmed.</b> ${D.cause}</p><p><b>Still unknown.</b> ${D.unknown.join(' ')}</p>
<p class="soft">${D.source} Amounts are rounded to the nearest rupee, so a sum can look ₹1 out.</p></details>`;
}
