// Owner page — Model Question Sets tab (D85a, D42, D45): examination folders → topics → question-set PDFs, separate from
// Study Resources. The same drill-down as Study Resources (resources.js) in its 'sets' mode: nothing new on the server.
import { drillDown } from './resources.js';

export function render(ctx, view) {
  return drillDown(ctx, view, 'sets');
}
