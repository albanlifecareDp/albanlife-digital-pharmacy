
export default async function handler(req, res) {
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

    const { request_id } = req.body || {};

    // The unique UUID is the customer's private status reference.
    if (
      typeof request_id !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(request_id)
    ) {
      return res.status(400).json({
        success: false,
        error: "Invalid prescription reference."
      });
    }

    const url =
      SUPABASE_URL +
      "/rest/v1/prescription_requests" +
      "?id=eq." + encodeURIComponent(request_id) +
      "&select=id,status,customer_message,updated_at";

    const response = await fetch(url, {
      method: "GET",
      headers: {
        apikey: SERVICE_KEY,
        Authorization: "Bearer " + SERVICE_KEY
      }
    });

    if (!response.ok) {
      throw new Error("Unable to retrieve prescription status.");
    }

    const records = await response.json();

    if (!Array.isArray(records) || records.length !== 1) {
      return res.status(404).json({
        success: false,
        error: "Prescription request not found."
      });
    }

    const record = records[0];

    const allowedStatuses = [
      "pending",
      "approved",
      "rejected",
      "more_info_required"
    ];

    if (!allowedStatuses.includes(record.status)) {
      throw new Error("Unknown prescription status.");
    }

    return res.status(200).json({
      success: true,
      status: record.status,
      customer_message: record.customer_message || "",
      updated_at: record.updated_at || null
    });

  } catch (error) {
    console.error("Prescription status error:", error);

    return res.status(500).json({
      success: false,
      error: "Unable to check prescription status. Please try again."
    });
  }
}
