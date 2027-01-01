
import { randomUUID } from "crypto";

export default async function handler(req, res) {

  if (req.method !== "POST") {
    return res.status(405).json({
      success: false,
      error: "Method not allowed."
    });
  }

  try {

    // SUPABASE SERVER CONFIGURATION

    const SUPABASE_URL =
      process.env.SUPABASE_URL ||
      process.env.NEXT_PUBLIC_SUPABASE_URL;

    const SERVICE_KEY =
      process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!SUPABASE_URL || !SERVICE_KEY) {
      throw new Error(
        "Server configuration is incomplete."
      );
    }

    // RECEIVE FILE DETAILS FROM CUSTOMER WEBSITE

    const {
      file_name,
      content_type,
      file_size
    } = req.body || {};

    // ALLOWED FILE TYPES

    const allowedTypes = {
      "image/jpeg": "jpg",
      "image/png": "png",
      "image/webp": "webp",
      "application/pdf": "pdf"
    };

    if (!allowedTypes[content_type]) {
      return res.status(400).json({
        success: false,
        error: "Only JPG, PNG, WEBP and PDF files are allowed."
      });
    }

    // CHECK FILE SIZE

    if (
      typeof file_size !== "number" ||
      !Number.isFinite(file_size) ||
      file_size <= 0 ||
      file_size > 10 * 1024 * 1024
    ) {
      return res.status(400).json({
        success: false,
        error: "File must be greater than zero and not exceed 10MB."
      });
    }

    // CHECK FILE NAME

    if (
      typeof file_name !== "string" ||
      file_name.length > 255
    ) {
      return res.status(400).json({
        success: false,
        error: "Invalid file name."
      });
    }

    // GENERATE A UNIQUE STORAGE FILE PATH

    const extension = allowedTypes[content_type];

    const uniqueFileName =
      randomUUID() + "." + extension;

    const filePath =
      "prescriptions/" + uniqueFileName;

    // CREATE SIGNED UPLOAD URL

    const bucket = "prescription-images";

    const uploadUrl =
      SUPABASE_URL.replace(/\/+$/, "") +
      "/storage/v1/object/upload/sign/" +
      bucket + "/" +
      filePath.split("/").map(encodeURIComponent).join("/");

    const uploadResponse = await fetch(uploadUrl, {
      method: "POST",
      headers: {
        apikey: SERVICE_KEY,
        Authorization: "Bearer " + SERVICE_KEY,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({})
    });

    const uploadData = await uploadResponse.json();

    if (!uploadResponse.ok) {

      console.error(
        "Supabase signed upload error:",
        uploadData
      );

      throw new Error(
        "Unable to create secure prescription upload."
      );
    }

    // EXTRACT SIGNED UPLOAD TOKEN

    let token = uploadData.token;

    if (!token && uploadData.url) {

      const signedUrl = new URL(
        uploadData.url,
        SUPABASE_URL.replace(/\/+$/, "") +
        "/storage/v1"
      );

      token = signedUrl.searchParams.get("token");
    }

    if (!token) {
      throw new Error(
        "Supabase did not return an upload token."
      );
    }

    // RETURN DATA EXPECTED BY CUSTOMER INDEX.HTML

    return res.status(200).json({

      success: true,

      path: filePath,

      token: token

    });

  } catch (error) {

    console.error(
      "Prescription upload preparation error:",
      error
    );

    return res.status(500).json({
      success: false,
      error:
        error.message ||
        "Unable to prepare prescription upload."
    });

  }

}
