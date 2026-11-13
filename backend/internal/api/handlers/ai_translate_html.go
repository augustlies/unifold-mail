package handlers

import (
	"context"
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
	onBatch func() error,
) (outSubject, outHTML, outText string, calls int, err error) {
	if strings.TrimSpace(rawHTML) != "" {
		doc, segs := sanitizer.ExtractSegments(rawHTML, translateMaxSegments, translateMaxRunes)
		batches := capBatches(aiprovider.SegmentBatch(segs, translateBatchMaxCount, translateBatchMaxRunes))
		if len(batches) == 0 {
			if strings.TrimSpace(subject) != "" {
				outSubject, _, err = tr.TranslateSegments(ctx, subject, []string{}, locale)
				if err != nil {
					return "", "", "", calls, err
				}
				calls++
				if onBatch != nil {
					if err := onBatch(); err != nil {
						return "", "", "", calls, err
					}
				}
			} else {
				outSubject = subject
			}
			return outSubject, doc.Render(), "", calls, nil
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
			if err != nil {
				return "", "", "", calls, err
			}
			calls++
			if onBatch != nil {
				if err := onBatch(); err != nil {
					return "", "", "", calls, err
				}
			}
			if bi == 0 {
				outSubject = translatedSubj
			}
			for j, idx := range batch {
				doc.Replace(idx, translatedSegs[j])
			}
		}
		return outSubject, doc.Render(), "", calls, nil
	}

	segs := sanitizer.PlainSegments(rawPlain, translateMaxSegments, translateMaxRunes)
	batches := capBatches(aiprovider.SegmentBatch(segs, translateBatchMaxCount, translateBatchMaxRunes))
	if len(batches) == 0 {
		if strings.TrimSpace(subject) != "" {
			outSubject, _, err = tr.TranslateSegments(ctx, subject, []string{}, locale)
			if err != nil {
				return "", "", "", calls, err
			}
			calls++
			if onBatch != nil {
				if err := onBatch(); err != nil {
					return "", "", "", calls, err
				}
			}
		} else {
			outSubject = subject
		}
		return outSubject, "", rawPlain, calls, nil
	}

	translatedAll := make([]string, len(segs))
	copy(translatedAll, segs)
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
		if err != nil {
			return "", "", "", calls, err
		}
		calls++
		if onBatch != nil {
			if err := onBatch(); err != nil {
				return "", "", "", calls, err
			}
		}
		if bi == 0 {
			outSubject = translatedSubj
		}
		for j, idx := range batch {
			translatedAll[idx] = translatedSegs[j]
		}
	}
	return outSubject, "", sanitizer.JoinPlainSegments(rawPlain, translatedAll), calls, nil
}

func capBatches(batches [][]int) [][]int {
	if len(batches) > translateMaxBatches {
		return batches[:translateMaxBatches]
	}
	return batches
}
