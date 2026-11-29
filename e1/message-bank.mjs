// The customer message bank (ticket 05d; section 1 decision 8): what a merchant-store customer writes to support,
// in English and Hinglish, some vague. Every text is written for this world; none is copied from a real customer.
// Placeholders come from the sender's own order, so a text never contradicts the records: {order} its WooCommerce
// number, {amount} its total in whole rupees, {item} one of its items, {method} how it was paid (UPI, card,
// netbanking, wallet). A text that names {order} is a message with an order_ref; one without it is not. The texts
// are data the model reads as untrusted input, so none carries an instruction. WORLD_VERSION holds this bank, so
// editing it is a new world version.
//
// `background` is what every store hears (delivery, sizes, invoices, coupons), a few vague ones included. Each cause
// family has its own bank, keyed by the cause's kind in e1/case.mjs; a new cause adds its bank here and the time its
// customers notice in case.mjs NOTICED.
export const MESSAGE_BANK = {
  // Background texts by when a customer writes them: `any` time after ordering, `waiting` once the order is
  // waiting_days old, `delivered` once it was paid delivered_days ago (WORLD_VERSION.messages), so a parcel never
  // arrives before it could have and never for an order that was not paid.
  background: {
    any: [
      'Can I change the delivery address for order #{order}? I moved last week.',
      'Please send a GST invoice for order #{order}, need it for office reimbursement.',
      'Coupon code is not working at checkout, says invalid. Is the sale over?',
      'Sale wala discount cart mein nahi dikh raha, kya karun?',
      'Do you deliver to Guwahati? Pincode check is not loading for me.',
      'I want to cancel order #{order}, ordered by mistake.',
      'Is the backpack waterproof? Planning to buy before my trip.',
      'hi need help with my order',
      'Pls call back, urgent',
    ],
    waiting: [
      'Hi, when will order #{order} be shipped? It has been a few days.',
      'Order {order} ka tracking link kahan milega? Mail mein nahi aaya.',
      'Order {order} ka status kya hai?',
    ],
    delivered: [
      'Not happy with the {item} I got. Can I exchange it?',
      '{item} mein problem hai, exchange ho sakta hai?',
      'The {item} arrived damaged. What do I do?',
      'Got my parcel, thanks! Loved the {item}.',
    ],
  },
  // razorpay-woocommerce issue #670 (https://github.com/razorpay/razorpay-woocommerce/issues/670), paraphrased from
  // its public symptom: in Authorize mode the order is marked Failed while the customer's money stays held. So the
  // customer sees the amount debited and no confirmation, or the order failed, and asks for the order or the money.
  plugin_670: [
    'Paid Rs {amount} by {method} for order #{order}, money is debited but your site says the order failed. Please check.',
    'Order {order} failed dikha raha hai lekin mere account se paise kat gaye. Kya karna hai?',
    'Payment done, amount deducted, but order status is Failed. Will it ship or do I pay again?',
    'Bhai paisa cut ho gaya, order fail ho gaya. Refund kab aayega?',
    'My order #{order} shows failed but my bank shows Rs {amount} gone. Please confirm the order.',
    'Site says payment failed but my bank says success. Which one is right?',
    'Order hua ya nahi? {method} se pay kiya tha, abhi tak koi confirmation nahi.',
    'Paid for order {order} a while ago, no confirmation mail yet but the amount is debited.',
    'Amount blocked in my account but order says failed. Not happy.',
    'something wrong with your payment page??',
    '{method} se pay kiya, phir bhi order failed. Order #{order}',
    'Money gone, no order. Pls help asap.',
  ],
  // Late authorization, from Razorpay's late-authorisation docs: the bank does not answer, the checkout spins and then
  // says the payment failed, the money may already be debited, and the payment app can show it pending, then
  // successful, later. So the customer writes about a payment that failed after a long wait, money gone, and asks
  // whether to pay again. A customer cannot tell this from #670, so some texts overlap; none names a cause.
  late_authorization: [
    'Payment page kept loading for 10 min then said failed. Rs {amount} debited from my account. Order #{order}',
    'Paid by {method} for order {order}, it said payment failed but my bank shows the money gone. Should I pay again?',
    'UPI app showed pending, your site said failed. Now app says success. Is my order #{order} confirmed?',
    'Payment failed ho gaya lekin paise kat gaye. Dobara pay karun kya?',
    'Order {order} failed, but Rs {amount} was deducted. When will I get it back?',
    'Checkout timed out after I paid. Amount debited, no order confirmation.',
    '{method} payment stuck for long then failed. Order #{order}. Please check from your side.',
    'Bank says payment successful, your site says failed. Confused.',
    'Paisa gaya, order failed dikha raha hai. Order {order}',
    'Payment failed but money deducted, pls refund or confirm order.',
  ],
};
