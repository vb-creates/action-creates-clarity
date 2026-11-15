import path from "node:path";
import { getDb } from "../lib/db";
import { DEFAULT_PEOPLE_IMPORT, importPeopleFile } from "../lib/import-people";

const file = process.argv[2] ? path.resolve(process.argv[2]) : path.resolve(DEFAULT_PEOPLE_IMPORT);
const counts = importPeopleFile(getDb(), file);
console.log(`Imported ${counts.people} people. Active ${counts.active}. In Conversation ${counts.inConversation}.`);
