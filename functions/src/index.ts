import { onRequest } from "firebase-functions/v2/https";
import { createApp } from "./app/createApp.js";

export const app = createApp();
export const api = onRequest({ region: "us-central1" }, app);
