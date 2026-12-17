from django.contrib import admin

from .models import Partner, PartnerDocument, PartnerDocumentLine, PartnerPayment


@admin.register(Partner)
class PartnerAdmin(admin.ModelAdmin):
    list_display = ('name', 'kind', 'company', 'phone', 'is_active')
    list_filter = ('kind', 'is_active', 'company')
    search_fields = ('name', 'phone', 'email', 'matricule_fiscale')


class LineInline(admin.TabularInline):
    model = PartnerDocumentLine
    extra = 0
    raw_id_fields = ('product',)


@admin.register(PartnerDocument)
class PartnerDocumentAdmin(admin.ModelAdmin):
    list_display = ('number', 'doc_type', 'status', 'partner', 'date', 'net_to_pay', 'amount_paid')
    list_filter = ('doc_type', 'status', 'company')
    search_fields = ('number', 'partner__name', 'partner_reference')
    inlines = [LineInline]
    raw_id_fields = ('partner', 'sales_channel')


@admin.register(PartnerPayment)
class PartnerPaymentAdmin(admin.ModelAdmin):
    list_display = ('document', 'partner', 'amount', 'method', 'date', 'due_date', 'status')
    list_filter = ('method', 'status', 'company')
    search_fields = ('reference', 'partner__name', 'document__number')
    raw_id_fields = ('partner', 'document')
