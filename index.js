// index.js
import { GoogleGenAI } from "@google/genai";
import "dotenv/config";
import express from "express";
import cors from "cors";
import multer from "multer";
import path from "path";
import fs from "fs";

const { PORT = 3000, GEMINI_API_KEY } = process.env;

if (!GEMINI_API_KEY) {
  console.warn("⚠️  GEMINI_API_KEY belum diisi di .env");
}

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static("public"));

// ──[ Upload setup ]─────────────────────────────────────────────────────────────
// pastikan folder uploads ada
const UPLOAD_DIR = path.join(process.cwd(), "uploads");
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR);

// filter mime: gambar + pdf saja (contoh tugas)
const ALLOW = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "application/pdf",
]);

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname);
    const base = path.basename(file.originalname, ext).replace(/\s+/g, "_");
    cb(null, `${Date.now()}_${base}${ext}`);
  },
});
const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB
  fileFilter: (_req, file, cb) => {
    if (ALLOW.has(file.mimetype)) cb(null, true);
    else cb(new Error("Tipe file tidak diizinkan"));
  },
});

// serve file uploads secara publik
app.use("/uploads", express.static(UPLOAD_DIR));

// endpoint upload: POST /api/upload (field name: "file")
app.post("/api/upload", upload.single("file"), (req, res) => {
  try {
    if (!req.file) {
      return res
        .status(400)
        .json({ error: { code: "NO_FILE", message: "Tidak ada file" } });
    }
    const { filename, mimetype, size } = req.file;
    const url = `/uploads/${filename}`;
    return res.json({
      ok: true,
      file: { name: filename, url, mime: mimetype, size },
    });
  } catch (e) {
    return res
      .status(500)
      .json({ error: { code: "UPLOAD_FAIL", message: e.message } });
  }
});

// ──[ Chat setup ]───────────────────────────────────────────────────────────────
const ai = new GoogleGenAI({ apiKey: GEMINI_API_KEY });

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, hasApiKey: Boolean(GEMINI_API_KEY) });
});

// POST /api/chat  { messages, attachments? }
app.post("/api/chat", async (req, res) => {
  try {
    const { messages, attachments = [] } = req.body;
    if (!messages || !Array.isArray(messages)) {
      return res.status(400).json({
        error: {
          code: "BAD_REQUEST",
          message:
            "Body harus { messages: Array<{role, content}>, attachments?: Array }",
        },
      });
    }

    // “sisipkan” ringkasan attachment ke akhir prompt user terakhir (biar model punya konteks)
    let contents = messages.map((m) => ({
      role: m.role, // 'user' | 'model'
      parts: [{ text: m.content }],
    }));

    if (attachments.length > 0) {
      const summary =
        "Lampiran pengguna:\n" +
        attachments
          .map(
            (a, i) =>
              `(${i + 1}) name=${a.name} mime=${a.mime} url=${a.url} size=${
                a.size
              }B`
          )
          .join("\n");
      contents.push({
        role: "user",
        parts: [{ text: summary }],
      });
    }

    const result = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents,
      systemInstruction: {
        parts: [
          {
            text: "Anda adalah asisten ramah. Jika ada lampiran, tanggapi seakan Anda memahami deskripsi file tersebut.",
          },
        ],
      },
    });

    const text = result?.text ?? "";
    return res
      .status(200)
      .json({ response: text || "Maaf, aku belum bisa menjawab sekarang." });
  } catch (e) {
    console.error("🔥 /api/chat ERROR", e);
    return res
      .status(500)
      .json({
        error: {
          code: "SERVER_ERROR",
          message: e?.message || "Terjadi kesalahan di server.",
        },
      });
  }
});

app.listen(PORT, () => {
  console.log(`I LOVE YOU ${PORT}`);
});
