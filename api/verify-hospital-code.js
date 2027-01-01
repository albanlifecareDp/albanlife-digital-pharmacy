
import { createHash } from "crypto";

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({
      success: false,
      error: "Method not allowed"
    });
  }

  try {
    const { hospital_name, hospital_code } = req.body || {};

    if (
      typeof hospital_name !== "string" ||
      typeof hospital_code !== "string" ||
      !hospital_name.trim() ||
      !hospital_code.trim() ||
      hospital_name.length > 200 ||
      hospital_code.length > 100
    ) {
      return res.status(400).json({
        success: false,
        error: "Please provide a valid hospital name and code."
      });
    }

    const supabaseUrl = process.env.SUPABASE_URL ||
      process.env.NEXT_PUBLIC_SUPABASE_URL;

    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const codeSecret = process.env.HOSPITAL_CODE_SECRET;

    if (!supabaseUrl || !serviceKey || !codeSecret) {
      return res.status(500).json({
        success: false,
        error: "Server configuration is incomplete."
      });
    }

    // Normalize the code before hashing it.
    const normalizedCode = hospital_code.trim().toUpperCase();

    const codeHash = createHash("sha256")
      .update(codeSecret + ":" + normalizedCode)
      .digest("hex");

    const url = new URL(
      "/rest/v1/partner_hospitals",
      supabaseUrl
    );

    url.searchParams.set(
      "select",
      "hospital_name,is_active"
    );

    url.searchParams.set(
      "hospital_code_hash",
      "eq." + codeHash
    );

    url.searchParams.set("limit", "1");

    const response = await fetch(url.toString(), {
      method: "GET",
      headers: {
        apikey: serviceKey,
        Authorization: "Bearer " + serviceKey
      }
    });

    if (!response.ok) {
      throw new Error("Hospital registry lookup failed.");
    }

    const hospitals = await response.json();
    const hospital = hospitals[0];

    if (
      !hospital ||
      !hospital.is_active ||
      hospital.hospital_name.trim().toLowerCase() !==
        hospital_name.trim().toLowerCase()
    ) {
      return res.status(404).json({
        success: false,
        verified: false,
        error: "Hospital name or code could not be verified."
      });
    }

    return res.status(200).json({
      success: true,
      verified: true,
      hospital_name: hospital.hospital_name,
      message: "Hospital code verified. Pharmacist approval is still required."
    });

  } catch (error) {
    console.error("Hospital verification error:", error.message);

    return res.status(500).json({
      success: false,
      error: "Unable to verify hospital at this time."
    });
  }
}
