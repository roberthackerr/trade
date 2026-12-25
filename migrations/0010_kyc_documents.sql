-- KYC document photos stored privately on Cloudinary (authenticated assets).
-- Only the signed URL / public id are kept in D1; the administrator views
-- them through the authenticated proxy /api/admin/kyc/document.
ALTER TABLE kyc_submissions ADD COLUMN document_front_id TEXT;
ALTER TABLE kyc_submissions ADD COLUMN document_front_url TEXT;
ALTER TABLE kyc_submissions ADD COLUMN document_back_id TEXT;
ALTER TABLE kyc_submissions ADD COLUMN document_back_url TEXT;
ALTER TABLE kyc_submissions ADD COLUMN selfie_id TEXT;
ALTER TABLE kyc_submissions ADD COLUMN selfie_url TEXT;
