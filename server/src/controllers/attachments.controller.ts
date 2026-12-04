import { Request, Response } from 'express';
import { prisma } from '../lib/prisma';
import { AuthenticatedRequest } from '../middleware/auth';
import {
  persistUploadedFile,
  readUploadedFile,
  removeUploadedFile,
} from '../middleware/upload';

export const uploadAttachment = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const file = req.file;
    const workingId = parseInt(req.body.working_id, 10);

    if (!file) {
      res.status(400).json({ error: 'No evidence file uploaded.' });
      return;
    }

    if (!workingId) {
      res.status(400).json({ error: 'Working item ID is required.' });
      return;
    }

    const storageKey = await persistUploadedFile(file);

    const attachment = await prisma.attachment.create({
      data: {
        working_id: workingId,
        uploaded_by: req.user?.user_id || 1,
        file_name: file.originalname,
        file_url: `/uploads/${storageKey}`,
        storage_key: storageKey,
      },
      include: {
        uploader: { select: { user_id: true, name: true, role: true } },
      },
    });

    if (req.user) {
      await prisma.auditActivityLog.create({
        data: {
          actor_id: req.user.user_id,
          action: 'UPLOAD_ATTACHMENT',
          entity_type: 'Attachment',
          entity_id: attachment.attachment_id,
          details: `Uploaded evidence ${attachment.file_name} for working item ${workingId}.`,
        },
      });
    }

    res.status(201).json({
      success: true,
      message: 'Evidence document uploaded successfully.',
      data: attachment,
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

export const uploadMultipleAttachments = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const files = req.files as Express.Multer.File[];
    const workingId = parseInt(req.body.working_id, 10);

    if (!files || files.length === 0) {
      res.status(400).json({ error: 'No evidence files uploaded.' });
      return;
    }

    if (!workingId) {
      res.status(400).json({ error: 'Working item ID is required.' });
      return;
    }

    const createdList = [];
    for (const file of files) {
      const storageKey = await persistUploadedFile(file);

      const attachment = await prisma.attachment.create({
        data: {
          working_id: workingId,
          uploaded_by: req.user?.user_id || 1,
          file_name: file.originalname,
          file_url: `/uploads/${storageKey}`,
          storage_key: storageKey,
        },
        include: {
          uploader: { select: { user_id: true, name: true, role: true } },
        },
      });

      if (req.user) {
        await prisma.auditActivityLog.create({
          data: {
            actor_id: req.user.user_id,
            action: 'UPLOAD_ATTACHMENT',
            entity_type: 'Attachment',
            entity_id: attachment.attachment_id,
            details: `Uploaded evidence ${attachment.file_name} for working item ${workingId}.`,
          },
        });
      }

      createdList.push(attachment);
    }

    res.status(201).json({
      success: true,
      message: `${createdList.length} evidence file(s) uploaded successfully.`,
      data: createdList,
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

export const downloadAttachment = async (req: Request, res: Response): Promise<void> => {
  try {
    const attachmentId = parseInt(req.params.id, 10);
    const attachment = await prisma.attachment.findUnique({
      where: { attachment_id: attachmentId },
    });

    if (!attachment) {
      res.status(404).json({ error: 'Attachment record not found.' });
      return;
    }

    const fileData = await readUploadedFile(attachment.storage_key);
    if (!fileData) {
      res.status(404).json({ error: 'Evidence file not found.' });
      return;
    }

    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${encodeURIComponent(attachment.file_name)}"`
    );
    if (fileData.mimeType) {
      res.setHeader('Content-Type', fileData.mimeType);
    }
    res.send(fileData.buffer);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

export const deleteAttachment = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const attachmentId = parseInt(req.params.id, 10);
    const attachment = await prisma.attachment.findUnique({
      where: { attachment_id: attachmentId },
    });

    if (!attachment) {
      res.status(404).json({ error: 'Attachment not found.' });
      return;
    }

    await removeUploadedFile(attachment.storage_key);

    await prisma.attachment.delete({
      where: { attachment_id: attachmentId },
    });

    res.json({ success: true, message: 'Attachment deleted.' });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

export const listAllEvidence = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const engagementId = req.query.engagement_id ? parseInt(req.query.engagement_id as string, 10) : undefined;

    const where: any = {};
    if (engagementId) {
      where.working_item = { engagement_id: engagementId };
    }

    const attachments = await prisma.attachment.findMany({
      where,
      include: {
        uploader: { select: { user_id: true, name: true, role: true } },
        working_item: {
          include: {
            checklist_item: true,
            engagement: {
              include: { client: true },
            },
          },
        },
      },
      orderBy: { uploaded_at: 'desc' },
    });

    res.json({ success: true, data: attachments });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};
