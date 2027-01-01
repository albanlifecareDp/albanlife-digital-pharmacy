
import { createHash, randomBytes } from "crypto";

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({
      success: false,
      error: "Method not allowed"
    });
  }

  try {
    const token = (req.headers.authorization || "")
      .replace(/^Bearer\s+/i, "");

    const { hospital_name } = req.body || {};

    if (!token) {
      return res.status(401).json({
        success: false,
        error: "Please log in first."
      });
    }

    if (
      typeof hospital_name !== "string" ||
      !hospital_name.trim() ||
      hospital_name.trim().length > 200
    ) {
      return res.status(400).json({
        success: false,
        error: "Enter a valid hospital name."
      });
    }

    const supabaseUrl =
      process.env.SUPABASE_URL ||
      process.env.NEXT_PUBLIC_SUPABASE_URL;

    const publicKey =
      process.env.SUPABASE_PUBLISHABLE_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

    const serviceKey =
      process.env.SUPABASE_SERVICE_ROLE_KEY;

    const codeSecret =
      process.env.HOSPITAL_CODE_SECRET;

    if (!supabaseUrl || !publicKey ||
        !serviceKey || !codeSecret) {
      throw new Error("Server configuration incomplete.");
    }

    // Verify the logged-in Supabase user.
    const userResponse = await fetch(
      `${supabaseUrl}/auth/v1/user`,
      {
        headers: {
          apikey: publicKey,
          Authorization: `Bearer ${token}`
        }
      }
    );

    if (!userResponse.ok) {
      return res.status(401).json({
        success: false,
        error: "Your login has expired. Please log in again."
      });
    }

    const user = await userResponse.json();

    // Check the administrator registry.
    const adminUrl = new URL(
      "/rest/v1/admin_users",
      supabaseUrl
    );

    adminUrl.searchParams.set("select", "user_id");
    adminUrl.searchParams.set("user_id", `eq.${user.id}`);
    adminUrl.searchParams.set("limit", "1");

    const adminResponse = await fetch(adminUrl, {
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`
      }
    });

    if (!adminResponse.ok) {
      throw new Error("Administrator verification failed.");
    }

    const admins = await adminResponse.json();

    if (!admins.length) {
      return res.status(403).json({
        success: false,
        error: "Administrator access denied."
      });
    }

    // Generate a strong, random hospital code.
    const hospitalCode = randomBytes(16)
      .toString("hex")
      .toUpperCase();

    const codeHash = createHash("sha256")
      .update(`${codeSecret}:${hospitalCode}`)
      .digest("hex");

    const insertResponse = await fetch(
      `${supabaseUrl}/rest/v1/partner_hospitals`,
      {
        method: "POST",
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          "Content-Type": "application/json",
          Prefer: "return=minimal"
        },
        body: JSON.stringify({
          hospital_name: hospital_name.trim(),
          hospital_code_hash: codeHash,
          is_active: true
        })
      }
    );

    if (!insertResponse.ok) {
      throw new Error("Could not register hospital.");
    }

    return res.status(201).json({
      success: true,
      hospital_name: hospital_name.trim(),
      hospital_code: hospitalCode,
      message: "Hospital registered. Save this code securely."
    });

  } catch (error) {
    console.error("Hospital registration error:", error.message);

    return res.status(500).json({
      success: false,
      error: "Unable to register hospital at this time."
    });
  }
}
