package handlers

import (
	"context"
	"errors"
	"strings"

	"github.com/unifold-project/unifold/backend/internal/aiprovider"
	"github.com/unifold-project/unifold/backend/internal/sanitizer"
)

const (
	translateMaxSegments   = 400
	translateMaxRunes      = 12000
	translateBatchMaxCount = 40
	translateBatchMaxRunes = 3000
	translateMaxBatches    = 6
)

func estimateTranslateBatches(rawHTML, rawPlain, subject string) int {
	var segs []string
	if strings.TrimSpace(rawHTML) != "" {
		_, segs = sanitizer.ExtractSegments(rawHTML, translateMaxSegments, translateMaxRunes)
	} else {
		segs = sanitizer.PlainSegments(rawPlain, translateMaxSegments, translateMaxRunes)
	}
	batches := aiprovider.SegmentBatch(segs, translateBatchMaxCount, translateBatchMaxRunes)
	if len(batches) > translateMaxBatches {
		return translateMaxBatches
	}
	if len(batches) == 0 && strings.TrimSpace(subject) != "" {
		return 1
	}
	return len(batches)
}

func translateBody(
	ctx context.Context,
	tr aiprovider.SegmentTranslator,
	subject, rawHTML, rawPlain, locale string,
) (outSubject, outHTML, outText string, calls int, err error) {
	if strings.TrimSpace(rawHTML) != "" {
		doc, segs := sanitizer.ExtractSegments(rawHTML, translateMaxSegments, translateMaxRunes)
		outSubject, calls, err = translateSegmentBatches(ctx, tr, subject, segs, locale, func(idx int, translated string) {
			doc.Replace(idx, translated)
		})
		if err != nil {
			return "", "", "", calls, err
		}
		return outSubject, doc.Render(), "", calls, nil
	}

	segs := sanitizer.PlainSegments(rawPlain, translateMaxSegments, translateMaxRunes)
	translatedAll := make([]string, len(segs))
	copy(translatedAll, segs)
	outSubject, calls, err = translateSegmentBatches(ctx, tr, subject, segs, locale, func(idx int, translated string) {
		translatedAll[idx] = translated
	})
	if err != nil {
		return "", "", "", calls, err
	}
	return outSubject, "", sanitizer.JoinPlainSegments(rawPlain, translatedAll), calls, nil
}

func translateSegmentBatches(
	ctx context.Context,
	tr aiprovider.SegmentTranslator,
	subject string,
	segs []string,
	locale string,
	apply func(idx int, translated string),
) (outSubject string, calls int, err error) {
	batches := capBatches(aiprovider.SegmentBatch(segs, translateBatchMaxCount, translateBatchMaxRunes))
	if len(batches) == 0 {
		if strings.TrimSpace(subject) != "" {
			outSubject, _, err = tr.TranslateSegments(ctx, subject, []string{}, locale)
			if err != nil {
				return "", calls, err
			}
			calls++
		} else {
			outSubject = subject
		}
		return outSubject, calls, nil
	}

	for bi, batch := range batches {
		batchSegs := make([]string, len(batch))
		for j, idx := range batch {
			batchSegs[j] = segs[idx]
		}
		batchSubj := ""
		if bi == 0 {
			batchSubj = subject
		}
		translatedSubj, translatedSegs, err := tr.TranslateSegments(ctx, batchSubj, batchSegs, locale)
		calls++
		if isBadModelReply(err) {
			// Small models sometimes answer one batch with broken JSON; one retry
			// usually fixes it and costs a single extra call.
			translatedSubj, translatedSegs, err = tr.TranslateSegments(ctx, batchSubj, batchSegs, locale)
			calls++
		}
		if err != nil {
			return "", calls, err
		}
		if bi == 0 {
			outSubject = translatedSubj
		}
		for j, idx := range batch {
			apply(idx, translatedSegs[j])
		}
	}
	return outSubject, calls, nil
}

func isBadModelReply(err error) bool {
	var ue *aiprovider.UpstreamError
	return errors.As(err, &ue) && ue.Kind == "bad_response"
}

func capBatches(batches [][]int) [][]int {
	if len(batches) > translateMaxBatches {
		return batches[:translateMaxBatches]
	}
	return batches
}
