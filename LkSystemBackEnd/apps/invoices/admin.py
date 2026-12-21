from django.contrib import admin

from .models import ManualInvoice, ManualInvoiceLine


class LineInline(admin.TabularInline):
    model = ManualInvoiceLine
    extra = 0


@admin.register(ManualInvoice)
class ManualInvoiceAdmin(admin.ModelAdmin):
    list_display = ('invoice_number', 'invoice_date', 'invoice_client_name', 'company', 'total')
    list_filter = ('company', 'payment_status')
    search_fields = ('invoice_number', 'invoice_client_name', 'invoice_client_phone')
    inlines = [LineInline]
