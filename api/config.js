export default function handler(request, response) {
  response.setHeader("Cache-Control", "no-store, max-age=0");
  if (request.method !== "GET") return response.status(405).json({ error: "Method not allowed." });
  const url = process.env.SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY;
  if (!url || !anonKey) return response.status(503).json({ error: "Supabase environment variables are not configured." });
  return response.status(200).json({ url, anonKey });
}
