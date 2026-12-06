from app.modules.rag import retrieval_chain


def test_real_retrieval_qa_is_not_replaced_by_the_fallback_shim():
    """The shim is for broken LangChain installs only.

    langchain.chains exports RetrievalQA lazily, so a shim installed before
    the first access used to shadow the real class, and every RAG query
    failed with "LangChain RetrievalQA is unavailable in this environment".
    """
    from langchain.chains import RetrievalQA

    assert RetrievalQA is not retrieval_chain._RetrievalQAShim
    assert hasattr(RetrievalQA, "from_chain_type")
