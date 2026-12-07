// Supabase Edge Function "hg": the whole backend of India's Hidden Gems (see app.js).
// Deploy: supabase functions deploy hg --no-verify-jwt   (it checks sign-in itself, with its own sessions)
import process from 'node:process';
import { createApp } from './app.js';

const port = Number(process.env.PORT || 8000);
createApp().listen(port, () => console.log(`India's Hidden Gems API listening on ${port}`));
