const { createClient } = require('@supabase/supabase-js');
const path = require('path');

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;
const BUCKET = process.env.SUPABASE_BUCKET || 'Book Images';

let supabase = null;
let configured = false;

if (
  SUPABASE_URL &&
  SUPABASE_SERVICE_KEY &&
  SUPABASE_SERVICE_KEY !== 'PASTE_YOUR_SUPABASE_SERVICE_ROLE_KEY_HERE'
) {
  supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, {
    auth: { persistSession: false }
  });
  configured = true;
} else {
  console.warn('\n  Supabase Storage not configured (SUPABASE_URL / SUPABASE_SERVICE_KEY missing).');
  console.warn('  Image uploads will be skipped until you set them in backend/.env.\n');
}

function safeExt(filename) {
  const ext = (path.extname(filename || '') || '.jpg').toLowerCase();
  if (!/^\.(jpe?g|png|webp|gif)$/.test(ext)) return '.jpg';
  return ext;
}

async function uploadCover(bookId, file) {
  if (!configured) return { imageUrl: null, imagePath: null };
  if (!file || !file.buffer) return { imageUrl: null, imagePath: null };

  const ext = safeExt(file.originalname);
  const objectPath = `${bookId}${ext}`;

  const { error: uploadErr } = await supabase
    .storage
    .from(BUCKET)
    .upload(objectPath, file.buffer, {
      contentType: file.mimetype || 'image/jpeg',
      upsert: true
    });

  if (uploadErr) {
    console.error('Image upload failed:', uploadErr.message);
    throw new Error(uploadErr.message);
  }

  const { data: pub } = supabase.storage.from(BUCKET).getPublicUrl(objectPath);
  return { imageUrl: pub.publicUrl, imagePath: objectPath };
}

async function deleteCover(imagePath) {
  if (!configured || !imagePath) return;
  const { error } = await supabase.storage.from(BUCKET).remove([imagePath]);
  if (error) console.warn('Image delete failed (non-fatal):', error.message);
}

module.exports = { uploadCover, deleteCover, configured, BUCKET };
