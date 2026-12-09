import Chooser from './Chooser';
import { FlagDialog, RatingDialog } from './Feedback';

// Pieces the engine renders into an element it keeps (rt.ui.into(el, name, props)).
// No `notes` piece: the walk makes no lesson-notes artefact (owner's order, 2026-12-09).
export default { chooser: Chooser, rating: RatingDialog, flag: FlagDialog };
