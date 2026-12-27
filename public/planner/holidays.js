// Your school holidays, so they can all be added to the planner with one button. The button only shows once there's something here.
// Most councils list term dates on their website; the holidays are the gaps in between. Add new ones once a year.
//
// AREA is the name on the button. Each line is a name, the first weekday off and the last weekday off, in date order.
export const AREA = '';
export const HOLIDAYS = [
  // ['October half-term', '2027-10-25', '2027-10-29'],
  // ['Christmas holidays', '2027-12-20', '2028-01-03'],
].map(([name, start, end]) => ({ name, start, end }));
