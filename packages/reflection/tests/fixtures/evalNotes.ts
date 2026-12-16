/**
 * Shared evaluation set for comparing reflection-engine approaches.
 * Both the static branch and the local-model branch are scored against this
 * same data, so their numbers can be compared directly. Do not tune this
 * file to make an approach look better; add cases instead.
 */

export type EvalTheme = 'trip' | 'health' | 'work' | 'reading' | 'home';

export interface EvalNote {
  id: string;
  text: string;
  theme: EvalTheme;
  /** True when a careful reader would say this note asks for something to be done. */
  isTask: boolean;
  /** The task is only hinted at; no rule keyword is present. Expected to be hard without a model. */
  implicit?: boolean;
  /** Words the generated task title should contain (lowercase), when isTask. */
  taskWords?: string[];
}

export const EVAL_NOTES: EvalNote[] = [
  // --- trip ---
  { id: 't1', theme: 'trip', isTask: true, taskWords: ['book', 'flights'], text: 'I need to book flights to Lisbon before prices go up' },
  { id: 't2', theme: 'trip', isTask: false, text: 'Flights to Lisbon are cheapest in March according to the fare tracker' },
  { id: 't3', theme: 'trip', isTask: false, text: 'Airfare for the Portugal trip drops in early spring' },
  { id: 't4', theme: 'trip', isTask: true, taskWords: ['renew', 'passport'], text: 'TODO: renew passport, it expires in June' },
  { id: 't5', theme: 'trip', isTask: true, taskWords: ['maya', 'itinerary'], text: 'Ask Maya whether she has finished the itinerary' },
  { id: 't6', theme: 'trip', isTask: false, text: 'Alfama is the oldest district and best explored on foot' },
  { id: 't7', theme: 'trip', isTask: true, implicit: true, text: 'The hotel still has not confirmed our reservation' },
  { id: 't8', theme: 'trip', isTask: false, text: 'Book notes on the Lisbon travel guide: trams, pastries, viewpoints' },
  { id: 't9', theme: 'trip', isTask: true, taskWords: ['travel', 'insurance'], text: 'Remember to buy travel insurance by Friday' },

  // --- health ---
  { id: 'h1', theme: 'health', isTask: true, taskWords: ['dentist'], text: 'Call the dentist to schedule a cleaning' },
  { id: 'h2', theme: 'health', isTask: false, text: 'Slept badly again, woke up at 4am three nights in a row' },
  { id: 'h3', theme: 'health', isTask: false, text: 'My rest has been poor all week and I keep waking before dawn' },
  { id: 'h4', theme: 'health', isTask: true, taskWords: ['run'], text: 'I should go for a run at least twice this week' },
  { id: 'h5', theme: 'health', isTask: false, text: 'I should have stretched before yesterday’s run' },
  { id: 'h6', theme: 'health', isTask: true, implicit: true, text: 'Running low on the blood pressure medication' },
  { id: 'h7', theme: 'health', isTask: false, text: 'Ran 5k in 29 minutes, a new personal best' },
  { id: 'h8', theme: 'health', isTask: true, taskWords: ['sleep'], text: 'How much sleep do I actually need to recover from long runs?' },

  // --- work ---
  { id: 'w1', theme: 'work', isTask: true, taskWords: ['send', 'proposal'], text: 'Must send the revised proposal to the client tomorrow' },
  { id: 'w2', theme: 'work', isTask: false, text: 'The client liked the pricing section of the proposal' },
  { id: 'w3', theme: 'work', isTask: false, text: 'Customer feedback on our quote was positive, especially the costs' },
  { id: 'w4', theme: 'work', isTask: true, taskWords: ['review', 'pull'], text: 'Review the open pull requests before standup' },
  { id: 'w5', theme: 'work', isTask: false, text: 'Plan for Q3 looks solid after the offsite' },
  { id: 'w6', theme: 'work', isTask: true, taskWords: ['budget'], text: 'Priya needs to approve the budget before we can hire' },
  { id: 'w7', theme: 'work', isTask: true, implicit: true, text: 'Nobody has replied to the vendor about the contract renewal' },
  { id: 'w8', theme: 'work', isTask: false, text: 'Meeting notes: the team agreed to ship weekly instead of monthly' },
  { id: 'w9', theme: 'work', isTask: true, taskWords: ['follow', 'recruiter'], text: 'Follow up: recruiter about the senior engineer role' },
  { id: 'w10', theme: 'work', isTask: false, text: 'Review of last sprint: velocity was up, bugs were down' },

  // --- reading ---
  { id: 'r1', theme: 'reading', isTask: false, text: 'Deep Work argues that focus is a skill that must be trained' },
  { id: 'r2', theme: 'reading', isTask: false, text: 'Newport says concentration is like a muscle you build through practice' },
  { id: 'r3', theme: 'reading', isTask: true, taskWords: ['finish', 'chapter'], text: 'Want to finish chapter 4 of Deep Work this weekend' },
  { id: 'r4', theme: 'reading', isTask: false, text: 'Shallow work is logistical and easy to replicate' },
  { id: 'r5', theme: 'reading', isTask: true, taskWords: ['summary', 'attention'], text: 'Write a one page summary of the attention residue idea' },
  { id: 'r6', theme: 'reading', isTask: false, text: 'The book is strongest when it gives concrete scheduling rituals' },
  { id: 'r7', theme: 'reading', isTask: true, implicit: true, text: 'The library copy of Thinking Fast and Slow is overdue' },

  // --- home ---
  { id: 'o1', theme: 'home', isTask: true, implicit: true, text: 'The tap in the kitchen is still dripping' },
  { id: 'o2', theme: 'home', isTask: true, taskWords: ['plumber'], text: 'Need to find a plumber who works weekends' },
  { id: 'o3', theme: 'home', isTask: false, text: 'The new bookshelf fits perfectly in the hallway' },
  { id: 'o4', theme: 'home', isTask: true, taskWords: ['pay', 'electricity'], text: 'Pay the electricity bill' },
  { id: 'o5', theme: 'home', isTask: false, text: 'Water the plants was done on Sunday by Sam' },
  { id: 'o6', theme: 'home', isTask: true, taskWords: ['landlord'], text: 'Don’t forget to email the landlord about the lease' },
  { id: 'o7', theme: 'home', isTask: false, text: 'We could have fixed the fence last summer' },
];

/**
 * Pairs that mean the same thing with little shared vocabulary. A good
 * "related notes" method should link them; word-overlap methods often miss.
 */
export const RELATED_PAIRS: Array<[string, string]> = [
  ['t2', 't3'],
  ['h2', 'h3'],
  ['w2', 'w3'],
  ['r1', 'r2'],
  ['o1', 'o2'],
];
