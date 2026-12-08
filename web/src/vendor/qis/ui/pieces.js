import Chooser from './Chooser';
import { FlagDialog, RatingDialog } from './Feedback';
import NotesWindow from './notebook/NotesWindow';

// Pieces the engine renders into an element it keeps (rt.ui.into(el, name, props)).
export default { chooser: Chooser, rating: RatingDialog, flag: FlagDialog, notes: NotesWindow };
