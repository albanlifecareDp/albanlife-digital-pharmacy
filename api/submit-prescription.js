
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

    const HOSPITAL_SECRET =
      process.env.HOSPITAL_CODE_SECRET;

    if (!SUPABASE_URL || !SERVICE_KEY) {
      throw new Error("Server configuration is incomplete.");
    }

    const {
      customer_name,
      customer_email,
      customer_phone,
      image_path,
      hospital_name,
      hospital_code
    } = req.body || {};

    // Validate customer details.
    if (
      typeof customer_name !== "string" ||
      customer_name.trim().length < 2 ||
      customer_name.trim().length > 150
    ) {
      return res.status(400).json({
        success: false,
        error: "Please enter a valid customer name."
      });
    }

    if (
      typeof customer_email !== "string" ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer_email.trim())
    ) {
      return res.status(400).json({
        success: false,
        error: "Please enter a valid email address."
      });
    }

    if (
      customer_phone !== undefined &&
      customer_phone !== null &&
      (
        typeof customer_phone !== "string" ||
        customer_phone.length > 30
      )
    ) {
      return res.status(400).json({
        success: false,
        error: "Invalid phone number."
      });
    }

    // Only accept paths created by the upload API.
    const validPath =
      typeof image_path === "string" &&
      /^incoming\/\d{4}-\d{2}-\d{2}\/[0-9a-f-]{36}\.(jpg|png|webp|pdf)$/i
        .test(image_path);

    if (!validPath) {
      return res.status(400).json({
        success: false,
        error: "Invalid prescription upload reference."
      });
    }

    // Confirm that the uploaded file exists in private storage.
    const storageResponse = await fetch(
      SUPABASE_URL +
      "/storage/v1/object/authenticated/" +
      "prescription-images/" +
      image_path.split("/").map(encodeURIComponent).join("/"),
      {
        method: "HEAD",
        headers: {
          "apikey": SERVICE_KEY,
          "Authorization": "Bearer " + SERVICE_KEY
        }
      }
    );

    if (!storageResponse.ok) {
      return res.status(400).json({
        success: false,
        error: "Prescription file not found. Please upload it again."
      });
    }

    let hospitalVerified = false;
    let cleanHospitalName = null;

    if (hospital_name !== undefined && hospital_name !== null) {
      if (
        typeof hospital_name !== "string" ||
        hospital_name.trim().length > 200
      ) {
        return res.status(400).json({
          success: false,
          error: "Invalid hospital name."
        });
      }

      cleanHospitalName = hospital_name.trim() || null;
    }

    // Verify the hospital code only when the customer supplies one.
    if (hospital_code) {
      if (
        typeof hospital_code !== "string" ||
        !cleanHospitalName ||
        !HOSPITAL_SECRET
      ) {
        return res.status(400).json({
          success: false,
          error: "Hospital name and a valid verification setup are required."
        });
      }

      const normalizedCode = hospital_code.trim().toUpperCase();

      const codeHash = crypto
        .createHash("sha256")
        .update(HOSPITAL_SECRET + ":" + normalizedCode)
        .digest("hex");

      const hospitalResponse = await fetch(
        SUPABASE_URL +
        "/rest/v1/partner_hospitals" +
        "?hospital_code_hash=eq." + codeHash +
        "&select=hospital_name,is_active",
        {
          headers: {
            "apikey": SERVICE_KEY,
            "Authorization": "Bearer " + SERVICE_KEY
          }
        }
      );

      const hospitals = await hospitalResponse.json();

      if (
        !hospitalResponse.ok ||
        !Array.isArray(hospitals) ||
        hospitals.length !== 1 ||
        hospitals[0].is_active !== true ||
        hospitals[0].hospital_name.trim().toLowerCase() !==
          cleanHospitalName.toLowerCase()
      ) {
        return res.status(400).json({
          success: false,
          error: "Hospital name or verification code is incorrect."
        });
      }

      hospitalVerified = true;
    }

    // Create the pharmacist review request.
    const insertResponse = await fetch(
      SUPABASE_URL + "/rest/v1/prescription_requests",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "apikey": SERVICE_KEY,
          "Authorization": "Bearer " + SERVICE_KEY,
          "Prefer": "return=representation"
        },
        body: JSON.stringify({
          customer_name: customer_name.trim(),
          customer_email: customer_email.trim().toLowerCase(),
          customer_phone: customer_phone
            ? customer_phone.trim()
            : null,
          image_path: image_path,
          hospital_name: cleanHospitalName,
          hospital_code_verified: hospitalVerified,
          status: "pending",
          ocr_status: "pending"
        })
      }
    );

    const inserted = await insertResponse.json();

    if (!insertResponse.ok || !inserted.length) {
      console.error("Prescription database error:", inserted);

      return res.status(500).json({
        success: false,
        error: "Unable to register your prescription request."
      });
    }

    return res.status(201).json({
      success: true,
      message: "Prescription submitted for pharmacist review.",
      request_id: inserted[0].id,
      status: "pending"
    });

  } catch (error) {
    console.error("Prescription submission error:", error);

    return res.status(500).json({
      success: false,
      error: "Unable to submit prescription. Please try again."
    });
  }
};
