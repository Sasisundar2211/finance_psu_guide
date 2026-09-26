"""Synthetic, development-only demo content for `manage.py seed_demo`.

Everything here is invented for a local review and says so in its visible text.
It is not course material, and no row created from it is a customer, an order or
a purchase. Questions are (text, A, B, C, D, correct, explanation).
"""

SYNTHETIC_NOTE = (
    "Synthetic demonstration content for a development review. "
    "It is not real Finance PSU course material."
)

DEMO_STUDENT_USERNAME = "demo_student"
# example.com is reserved for documentation (RFC 2606), so no real inbox exists.
DEMO_STUDENT_EMAIL = "demo.student@example.com"
DEMO_EDITOR_USERNAME = "demo_editor"

COURSES = [
    {
        "title": "Financial Accounting Foundations (Demo)",
        "short_description": (
            "Demo course: accounting concepts, books of account, depreciation, "
            "cash flows and ratios for PSU finance exams."
        ),
        "subjects_covered": [
            "Accounting concepts",
            "Journal, ledger and trial balance",
            "Depreciation",
            "Cash flow statements",
            "Ratio analysis",
        ],
        # (duration_months, price_paise)
        "plans": [(3, 149900), (6, 249900), (12, 399900)],
        "books": [
            {
                "title": "Accounting Fundamentals",
                "chapters": [
                    {
                        "title": "Accounting Concepts and Conventions",
                        "practice": [
                            ("Which concept assumes that a business will continue to operate for the foreseeable future?",
                             "Going concern", "Money measurement", "Accrual", "Conservatism", "A",
                             "Going concern: assets are valued on the basis that the business will not be wound up."),
                            ("Recording revenue when it is earned, not when cash is received, follows which concept?",
                             "Consistency", "Accrual", "Materiality", "Business entity", "B",
                             "Accrual: income and expenses belong to the period in which they are earned or incurred."),
                            ("\"Anticipate no profit, but provide for all possible losses\" describes which convention?",
                             "Full disclosure", "Consistency", "Prudence (conservatism)", "Dual aspect", "C",
                             "Prudence: losses are recognised when foreseen, gains only when realised."),
                        ],
                    },
                    {
                        "title": "Journal, Ledger and Trial Balance",
                        "practice": [
                            ("A trial balance is prepared mainly to check:",
                             "The profitability of the business", "The arithmetical accuracy of ledger balances",
                             "The cash position", "The tax liability", "B",
                             "Equal debit and credit totals indicate arithmetical accuracy, not the absence of every error."),
                            ("Which error is NOT disclosed by a trial balance?",
                             "Posting an amount to the wrong side of an account", "Omitting one side of an entry",
                             "Complete omission of a transaction from the books", "Wrong balancing of an account", "C",
                             "If a transaction is omitted entirely, both debit and credit are missing, so the totals still agree."),
                            ("Under the double-entry system, every debit has:",
                             "An equal and corresponding credit", "A larger credit", "No corresponding entry",
                             "A matching debit in another account", "A",
                             "Double entry records both aspects of every transaction for the same amount."),
                        ],
                    },
                    {
                        "title": "Depreciation Methods",
                        "practice": [
                            ("Under the straight-line method, the annual depreciation charge:",
                             "Increases every year", "Decreases every year", "Remains the same every year",
                             "Depends on market value", "C",
                             "Straight line spreads (cost minus residual value) evenly over the useful life."),
                            ("A machine costs Rs 1,00,000, has a residual value of Rs 10,000 and a useful life of 9 years. Annual straight-line depreciation is:",
                             "Rs 11,111", "Rs 10,000", "Rs 9,000", "Rs 12,000", "B",
                             "(1,00,000 - 10,000) / 9 = Rs 10,000 per year."),
                            ("Under the written-down value method, depreciation is calculated on:",
                             "The original cost every year", "The opening book value of the asset",
                             "The residual value", "The replacement cost", "B",
                             "WDV applies a fixed rate to the reducing opening book value."),
                        ],
                    },
                ],
            },
            {
                "title": "Financial Statements",
                "chapters": [
                    {
                        "title": "Cash Flow Statements",
                        "practice": [
                            ("Purchase of machinery is a cash outflow from:",
                             "Operating activities", "Investing activities", "Financing activities",
                             "It is not a cash flow", "B",
                             "Acquiring long-term assets is an investing activity."),
                            ("Under AS 3, interest paid by a non-financial enterprise is classified as:",
                             "Operating activities", "Investing activities", "Financing activities",
                             "Non-cash transactions", "C",
                             "AS 3 classifies interest and dividends paid as financing activities for non-financial enterprises."),
                            ("Under the indirect method, depreciation is added back to net profit because it is:",
                             "A cash inflow", "A non-cash expense", "A financing item", "An investing item", "B",
                             "Depreciation reduced profit without any cash leaving the business."),
                        ],
                    },
                    {
                        "title": "Ratio Analysis",
                        "practice": [
                            ("The current ratio is:",
                             "Current assets / current liabilities", "Quick assets / current liabilities",
                             "Total debt / equity", "Net profit / sales", "A",
                             "It measures short-term liquidity."),
                            ("The quick (acid-test) ratio excludes which item from current assets?",
                             "Trade receivables", "Cash at bank", "Inventories", "Marketable securities", "C",
                             "Inventories are the least liquid current asset, so they are excluded."),
                            ("The debt-equity ratio mainly measures:",
                             "Liquidity", "Long-term solvency", "Profitability", "Operating efficiency", "B",
                             "It compares long-term borrowed funds with owners' funds."),
                        ],
                    },
                ],
            },
        ],
    },
    {
        "title": "GST and Taxation Essentials (Demo)",
        "short_description": (
            "Demo course: the structure of GST in India and the input tax credit rules "
            "most often tested in PSU finance exams."
        ),
        "subjects_covered": ["GST structure", "Input tax credit"],
        "plans": [(3, 99900), (6, 169900), (12, 249900)],
        "books": [
            {
                "title": "GST Basics",
                "chapters": [
                    {
                        "title": "Structure of GST in India",
                        "practice": [
                            ("GST was introduced in India with effect from:",
                             "1 April 2017", "1 July 2017", "1 April 2018", "1 January 2017", "B",
                             "GST replaced most indirect taxes on 1 July 2017."),
                            ("On an intra-State supply, which taxes are levied?",
                             "IGST only", "CGST and SGST/UTGST", "CGST only", "IGST and SGST", "B",
                             "Intra-State supplies attract central tax and State (or Union territory) tax."),
                            ("IGST is levied on:",
                             "Intra-State supplies", "Inter-State supplies", "Exempt supplies only",
                             "Supplies within a Union territory only", "B",
                             "Integrated tax applies to inter-State supplies, including imports."),
                        ],
                    },
                    {
                        "title": "Input Tax Credit",
                        "practice": [
                            ("Input tax credit of IGST must first be used to pay:",
                             "CGST", "SGST", "IGST", "Cess", "C",
                             "Section 49 requires IGST credit to be utilised towards IGST first."),
                            ("Can CGST credit be used to pay SGST?",
                             "Yes, always", "No", "Only for exports", "Only with approval", "B",
                             "CGST credit cannot be utilised for SGST/UTGST, and vice versa."),
                            ("Which document is generally required to claim input tax credit?",
                             "A purchase order", "A valid tax invoice", "A delivery challan only", "A quotation", "B",
                             "Possession of a tax invoice (or prescribed document) is a condition for ITC."),
                        ],
                    },
                ],
            },
        ],
    },
]

MOCK_TESTS = [
    {
        "title": "Accounts & Finance Mock Test 1 (Demo)",
        "description": "Demo timed mock test: 10 questions on accounting standards and financial statements. "
        + SYNTHETIC_NOTE,
        "duration_minutes": 15,
        "courses": ["Financial Accounting Foundations (Demo)"],
        "standalone_price_paise": None,
        "questions": [
            ("Which Accounting Standard in India deals with cash flow statements?",
             "AS 2", "AS 3", "AS 9", "AS 10", "B", ""),
            ("Under AS 2, inventories are valued at:",
             "Cost", "Net realisable value", "Lower of cost and net realisable value", "Market price", "C", ""),
            ("Goodwill is:",
             "A current asset", "A fictitious asset", "An intangible asset", "A liability", "C", ""),
            ("Capital expenditure results in:",
             "Day-to-day running costs", "Acquisition or improvement of a long-term asset",
             "A reduction in liabilities only", "Payment of dividends", "B", ""),
            ("A bank reconciliation statement reconciles:",
             "Cash book (bank column) balance with the pass book balance", "Debtors with creditors",
             "Sales with purchases", "Profit with cash", "A", ""),
            ("Working capital equals:",
             "Total assets - total liabilities", "Current assets - current liabilities",
             "Fixed assets - long-term loans", "Equity + reserves", "B", ""),
            ("Cost of goods sold is Rs 6,00,000 and average inventory is Rs 1,50,000. The inventory turnover ratio is:",
             "2 times", "3 times", "4 times", "6 times", "C", ""),
            ("Creating a provision for doubtful debts applies which convention?",
             "Consistency", "Prudence", "Materiality", "Going concern", "B", ""),
            ("Which of these is a liability?",
             "Prepaid rent", "Accrued income", "Outstanding salaries", "Trade receivables", "C", ""),
            ("Which Schedule to the Companies Act, 2013 prescribes the format of the balance sheet?",
             "Schedule I", "Schedule II", "Schedule III", "Schedule V", "C", ""),
        ],
    },
    {
        "title": "GST Quick Mock (Demo)",
        "description": "Demo timed mock test: 5 questions on GST. Also sold on its own. " + SYNTHETIC_NOTE,
        "duration_minutes": 10,
        "courses": ["GST and Taxation Essentials (Demo)"],
        "standalone_price_paise": 9900,
        "questions": [
            ("The GST Council is chaired by:",
             "The Prime Minister", "The Union Finance Minister", "The RBI Governor",
             "The Chief Justice of India", "B", ""),
            ("Which Article of the Constitution provides for the GST Council?",
             "Article 246A", "Article 269A", "Article 279A", "Article 366", "C", ""),
            ("GSTR-1 contains details of:",
             "Outward supplies", "Inward supplies only", "Annual turnover only", "Tax deducted at source", "A", ""),
            ("HSN codes are used to classify:",
             "Services", "Goods", "Taxpayers", "Invoices", "B", ""),
            ("Under the reverse charge mechanism, GST is paid by:",
             "The supplier", "The recipient", "The e-commerce operator in every case", "The transporter", "B", ""),
        ],
    },
]

BLOG_POSTS = [
    {
        "slug": "demo-planning-psu-finance-preparation",
        "title": "Planning your PSU finance exam preparation (demo post)",
        "body": (
            SYNTHETIC_NOTE + "\n\n"
            "Start by listing the syllabus areas you will be tested on, then split them into weekly "
            "blocks. Read each chapter once, attempt its practice questions, and note every question "
            "you got wrong. Take a timed mock test at the end of each fortnight to check your pace."
        ),
    },
    {
        "slug": "demo-using-practice-questions",
        "title": "Getting the most from practice questions (demo post)",
        "body": (
            SYNTHETIC_NOTE + "\n\n"
            "Practice questions are most useful straight after reading a chapter. Answer without looking "
            "at the text, read the explanation for every question (including the ones you got right), "
            "and revisit the chapter where your answers were weakest."
        ),
    },
]
