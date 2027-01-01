
const crypto = require("crypto");

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({
      success: false,
      error: "Method not allowed."
    });
  }

  try {
    const SUPABASE_URL =
      process.env.SUPABASE_URL ||
      process.env.NEXT_PUBLIC_SUPABASE_URL;

    const SERVICE_KEY =
      process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!SUPABASE_URL || !SERVICE_KEY) {
      throw new Error("Server configuration is incomplete.");
    }

    const { file_name, content_type, file_size } = req.body || {};

    const allowedTypes = [
      "image/jpeg",
      "image/png",
      "image/webp",
      "application/pdf"
    ];

    if (
      typeof file_name !== "string" ||
      !file_name.trim() ||
      typeof content_type !== "string" ||
      !allowedTypes.includes(content_type) ||
      !Number.isInteger(file_size) ||
      file_size <= 0 ||
      file_size > 10 * 1024 * 1024
    ) {
      return res.status(400).json({
        success: false,
        error: "Invalid file. Upload a JPG, PNG, WEBP or PDF up to 10MB."
      });
    }

    const extensionByType = {
      "image/jpeg": "jpg",
      "image/png": "png",
      "image/webp": "webp",
      "application/pdf": "pdf"
    };

    const extension = extensionByType[content_type];

    const filePath =
      "incoming/" +
      new Date().toISOString().slice(0, 10) +
      "/" +
      crypto.randomUUID() +
      "." +
      extension;

    const response = await fetch(
      SUPABASE_URL +
      "/storage/v1/object/upload/sign/" +
      "prescription-images/" +
      filePath,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "apikey": SERVICE_KEY,
          "Authorization": "Bearer " + SERVICE_KEY
        },
        body: JSON.stringify({
          upsert: false
        })
      }
    );

    const result = await response.json();

    if (!response.ok || !result.token) {
      console.error("Supabase upload URL error:", result);

      return res.status(500).json({
        success: false,
        error: "Unable to prepare secure prescription upload."
      });
    }

    return res.status(200).json({
      success: true,
      path: filePath,
      token: result.token
    });

  } catch (error) {
    console.error("Prescription upload preparation error:", error);

    return res.status(500).json({
      success: false,
      error: "Unable to prepare prescription upload."
    });
  }
};
