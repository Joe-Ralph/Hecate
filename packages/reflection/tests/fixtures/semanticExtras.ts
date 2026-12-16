/**
 * Extra labelled data for the on-device model, kept apart from the shared
 * evaluation set (evalNotes.ts) so that set's scores stay comparable
 * between branches.
 */

/**
 * Development set for hinted tasks: used to choose the scoring method and
 * threshold, so the shared evaluation set is never tuned on. None of these
 * sentences appear among the detector's examples or in evalNotes.ts.
 */
export const HINT_DEV: Array<{ text: string; needsAction: boolean }> = [
  { needsAction: true, text: 'The printer is out of toner again' },
  { needsAction: true, text: 'Mum has been waiting for me to call her back since Sunday' },
  { needsAction: true, text: 'The car is due for its annual service' },
  { needsAction: true, text: 'My driving licence runs out next month' },
  { needsAction: true, text: 'The dishwasher is leaking onto the floor' },
  { needsAction: true, text: 'Still no response from the insurance company about the claim' },
  { needsAction: true, text: 'The electricity meter reading has not been submitted' },
  { needsAction: true, text: 'We have run out of dog food' },
  { needsAction: true, text: 'The conference registration closes on Thursday' },
  { needsAction: true, text: 'The old landlord has not returned the deposit yet' },
  { needsAction: true, text: 'The back tyre on the car looks worn out' },
  { needsAction: true, text: 'Two expense reports are still waiting for my signature' },
  { needsAction: true, text: 'The fridge light has burned out' },
  { needsAction: true, text: 'The domain name for the website lapses in ten days' },
  { needsAction: true, text: 'Tom asked twice for the slides and I have not sent them' },
  { needsAction: false, text: 'The concert last night was louder than I expected' },
  { needsAction: false, text: 'Sourdough needs a longer proof in cold weather' },
  { needsAction: false, text: 'The new manager started on Monday and seems friendly' },
  { needsAction: false, text: 'I really enjoyed the documentary about octopuses' },
  { needsAction: false, text: 'The train to Edinburgh takes about four hours' },
  { needsAction: false, text: 'Our team won the quiz night for the first time' },
  { needsAction: false, text: 'Stoicism teaches that we control only our own judgments' },
  { needsAction: false, text: 'The kids loved the science museum' },
  { needsAction: false, text: 'The repair shop fixed the washing machine yesterday' },
  { needsAction: false, text: 'The deposit came back from the old landlord last week' },
  { needsAction: false, text: 'Autumn is my favourite season for long walks' },
  { needsAction: false, text: 'The presentation was well received by the board' },
  { needsAction: false, text: 'I renewed the car insurance this morning' },
  { needsAction: false, text: 'The essay compares two theories of motivation' },
  { needsAction: false, text: 'The dog food delivery came on time' },
];

/**
 * Task titles for de-duplication. Items with the same `group` are the same
 * task in different words; `null` marks a different task that merely looks
 * similar to one of the groups (same verb or same object).
 */
export const DUPLICATE_TASKS: Array<{ text: string; group: string | null }> = [
  { group: 'flights', text: 'Book flights to Lisbon' },
  { group: 'flights', text: 'Reserve plane tickets for the Portugal trip' },
  { group: 'dentist', text: 'Call the dentist to schedule a cleaning' },
  { group: 'dentist', text: 'Make an appointment to get my teeth cleaned' },
  { group: 'power', text: 'Pay the electricity bill' },
  { group: 'power', text: 'Settle the power bill' },
  { group: 'lease', text: 'Email the landlord about the lease' },
  { group: 'lease', text: 'Write to the property owner regarding the rental contract' },
  { group: 'insurance', text: 'Buy travel insurance' },
  { group: 'insurance', text: 'Get insurance cover for the trip' },
  { group: 'proposal', text: 'Send the revised proposal to the client' },
  { group: 'proposal', text: 'Send the client the updated proposal' },
  { group: null, text: 'Call the plumber about the kitchen tap' },
  { group: null, text: 'Pay the water bill' },
  { group: null, text: 'Book a hotel in Lisbon' },
  { group: null, text: 'Email the landlord about the broken heater' },
  { group: null, text: 'Send the invoice to the client' },
  { group: null, text: 'Buy a travel adapter' },
];
